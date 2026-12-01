import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { sqlMarks } from 'src/srs/shared/mysql-result'
import { WO_STATEMENT_TYPES_SQL, wholeOnlySql } from 'src/srs/billing/reconciliation-sql'
import { ItemRejectReason, RejectedItem } from '../reconciliation-conflict.error'

/** La fila del cheque bloqueada (candado 2). */
export type LockedCheck = {
  id: number
  idDealer: number
  workflow: number
  idAuthor: number
  checkNumber: string | null
  amount: number | null
  checkDate: string
  notes: string | null
}

/** Una fila del cheque que sale (paso 3b): su id y su invoice. */
export type OutgoingRow = {
  id: number
  idStatement: number | null
  idStatementInvRel: number | null
  /** La invoice de la fila: la entera o la de la línea. */
  invoiceId: number | null
  nroBilled: number
}

/** Una línea que entra, leída fuera de la transacción (D19): su invoice real y si P10 la deja entrar por línea. */
export type IncomingLine = {
  idStatementInvRel: number
  idStatement: number
  idEmployeeWork: number | null
  wholeOnly: boolean
}

function num(v: unknown): number {
  const n = Number(v)
  return Number.isFinite(n) ? n : 0
}

function numOrNull(v: unknown): number | null {
  return v == null ? null : num(v)
}

function dateStr(value: unknown): string {
  if (value instanceof Date) {
    const y = value.getFullYear()
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const d = String(value.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return String(value ?? '').slice(0, 10)
}

/** `bw.id NOT IN (…)` de las filas que el mismo pedido saca (D3: la revalidación las excluye). */
function excludingSql(alias: string, removedIds: readonly number[]): { sql: string; params: number[] } {
  if (!removedIds.length) return { sql: '', params: [] }
  return { sql: ` AND ${alias}.id NOT IN (${sqlMarks(removedIds)})`, params: [...removedIds] }
}

/**
 * Las lecturas que deciden una escritura de la conciliación (plans/plan-reconciliations-v0, §9.3). Conexión principal:
 * dentro de la transacción del orquestador corren por su conexión, después de los candados.
 */
@Injectable()
export class ReconciliationRulesRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /**
   * Candado 2 (§9.3 paso 3): la fila del cheque de la empresa, del dealer, activo y total, `FOR UPDATE`. `null` si ya no
   * está así (otro lo borró, o no es de la empresa): el que llama da 409 `CHECK_CHANGED`.
   */
  async lockCheck(id: number, idDealerProvider: number, idDealer: number): Promise<LockedCheck | null> {
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT id, id_dealer, workflow, id_autor, check_number, amount, fecha, observation
         FROM BILLING
        WHERE id = ? AND id_dealer_provider = ? AND id_dealer = ? AND estado = 1 AND is_partial = 0
          FOR UPDATE`,
      [id, idDealerProvider, idDealer],
    )
    const r = rows[0]
    if (!r) return null
    return {
      id: num(r.id),
      idDealer: num(r.id_dealer),
      workflow: num(r.workflow),
      idAuthor: num(r.id_autor),
      checkNumber: r.check_number == null ? null : String(r.check_number),
      amount: r.amount == null ? null : num(r.amount),
      checkDate: dateStr(r.fecha),
      notes: r.observation == null ? null : String(r.observation),
    }
  }

  /**
   * Paso 3b: las filas que salen, **leídas con el cheque bloqueado** y `FOR UPDATE`. Sin `ids`, todas las del cheque
   * (Delete). Ese mismo conjunto se usa para borrar, recalcular el estado y el log.
   */
  async lockOutgoingRows(idBilling: number, ids: readonly number[] | null): Promise<OutgoingRow[]> {
    if (ids && !ids.length) return []
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT bw.id, bw.id_statement, bw.id_statement_inv_rel, bw.nro_billed, isir.id_statement AS line_statement
         FROM BILLING_WO_REL bw
         LEFT JOIN INVOICE_STATEMENT_INV_REL isir ON isir.id = bw.id_statement_inv_rel
        WHERE bw.id_billing = ?${ids ? ` AND bw.id IN (${sqlMarks(ids)})` : ''}
        ORDER BY bw.id
          FOR UPDATE`,
      [idBilling, ...(ids ?? [])],
    )
    return rows.map((r) => {
      const idStatement = numOrNull(r.id_statement)
      return {
        id: num(r.id),
        idStatement,
        idStatementInvRel: numOrNull(r.id_statement_inv_rel),
        invoiceId: idStatement ?? numOrNull(r.line_statement),
        nroBilled: num(r.nro_billed),
      }
    })
  }

  /**
   * Las líneas que entran, con su invoice real (D19: se toma de `INVOICE_STATEMENT_INV_REL.id_statement`, no del pedido)
   * y su tipo. Fuera de la transacción: solo decide qué invoices bloquear y si P10 deja entrar la línea (si no, 400).
   */
  async incomingLines(ids: readonly number[], idDealerProvider: number, idDealer: number): Promise<IncomingLine[]> {
    if (!ids.length) return []
    // Solo las de la empresa y el dealer del cheque (review de código R2): de afuera no se dice nada; la revalidación
    // las rechaza como una línea que no existe.
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT r.id, r.id_statement, r.id_employee_work, ${wholeOnlySql('s')} AS whole_only
         FROM INVOICE_STATEMENT_INV_REL r
         JOIN INVOICE_STATEMENT s ON s.id = r.id_statement AND s.id_dealer_provider = ? AND s.id_dealer = ?
        WHERE r.id IN (${sqlMarks(ids)})`,
      [idDealerProvider, idDealer, ...ids],
    )
    return rows.map((r) => ({
      idStatementInvRel: num(r.id),
      idStatement: num(r.id_statement),
      idEmployeeWork: numOrNull(r.id_employee_work),
      wholeOnly: num(r.whole_only) === 1,
    }))
  }

  /** De las invoices pedidas, las de la empresa y el dealer del cheque: solo esas se bloquean (review de código R2). */
  async inScopeStatements(ids: readonly number[], idDealerProvider: number, idDealer: number): Promise<number[]> {
    if (!ids.length) return []
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT id FROM INVOICE_STATEMENT WHERE id IN (${sqlMarks(ids)}) AND id_dealer_provider = ? AND id_dealer = ?`,
      [...ids, idDealerProvider, idDealer],
    )
    return rows.map((r) => num(r.id))
  }

  /** Los dealers de las invoices dadas que no son `idDealer` (las filas de un cheque viejo; review de código R3). */
  async otherDealersOf(ids: readonly number[], idDealer: number): Promise<number[]> {
    if (!ids.length) return []
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT DISTINCT id_dealer FROM INVOICE_STATEMENT WHERE id IN (${sqlMarks(ids)}) AND id_dealer <> ?`,
      [...ids, idDealer],
    )
    return rows.map((r) => num(r.id_dealer))
  }

  /** Check # repetido (D9): por empresa y dealer, entre cheques totales activos, sin contar el propio. */
  async checkNumberTaken(idDealerProvider: number, idDealer: number, checkNumber: string, exceptId: number | null): Promise<boolean> {
    const rows: Array<unknown> = await this.db.query(
      `SELECT 1 FROM BILLING
        WHERE id_dealer_provider = ? AND id_dealer = ? AND check_number = ? AND estado = 1 AND is_partial = 0
          ${exceptId ? 'AND id <> ?' : ''}
        LIMIT 1`,
      exceptId ? [idDealerProvider, idDealer, checkNumber, exceptId] : [idDealerProvider, idDealer, checkNumber],
    )
    return rows.length > 0
  }

  /**
   * D3, invoices enteras que entran, con los candados tomados: de la empresa, activa, del dealer del cheque, sin cobro
   * entero y sin líneas cobradas, sin contar las filas que el mismo pedido saca.
   */
  async revalidateWhole(
    ids: readonly number[],
    idDealerProvider: number,
    idDealer: number,
    removedIds: readonly number[],
  ): Promise<RejectedItem[]> {
    if (!ids.length) return []
    const exW = excludingSql('bw', removedIds)
    const exL = excludingSql('bw', removedIds)
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT s.id, s.id_dealer, s.estado, s.full_nro,
              (SELECT b.check_number FROM BILLING_WO_REL bw
                 JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = s.id_dealer_provider
                WHERE bw.id_statement = s.id${exW.sql} ORDER BY bw.id LIMIT 1) AS whole_check,
              (SELECT COUNT(*) FROM BILLING_WO_REL bw
                 JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = s.id_dealer_provider
                WHERE bw.id_statement = s.id${exW.sql}) AS whole_paid,
              (SELECT COUNT(*) FROM INVOICE_STATEMENT_INV_REL pr
                 JOIN BILLING_WO_REL bw ON bw.id_statement_inv_rel = pr.id
                 JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = s.id_dealer_provider
                WHERE pr.id_statement = s.id${exL.sql}) AS paid_lines
         FROM INVOICE_STATEMENT s
        WHERE s.id IN (${sqlMarks(ids)}) AND s.id_dealer_provider = ?`,
      [...exW.params, ...exW.params, ...exL.params, ...ids, idDealerProvider],
    )
    const byId = new Map(rows.map((r) => [num(r.id), r]))
    const out: RejectedItem[] = []
    for (const id of ids) {
      const r = byId.get(id)
      // Fuera de la empresa o del dealer del cheque: el mismo rechazo que una invoice que no existe, sin datos (R2).
      const ours = r != null && num(r.id_dealer) === idDealer
      const reject = (reason: ItemRejectReason, extra: Partial<RejectedItem> = {}) =>
        out.push({ idStatement: id, idStatementInvRel: null, reason, invoiceNumber: ours ? String(r!.full_nro ?? '') : null, ...extra })
      if (!ours) reject('other_dealer')
      else if (num(r.estado) !== 1) reject('invoice_deleted')
      else if (num(r.whole_paid) > 0) reject('paid_other_check', { checkNumber: r.whole_check == null ? null : String(r.whole_check) })
      else if (num(r.paid_lines) > 0) reject('has_paid_lines')
    }
    return out
  }

  /**
   * D3, líneas que entran, con los candados tomados: de la empresa, invoice activa y del dealer del cheque, la línea viva
   * (la WO activa con ese servicio, o la línea libre de una Generic), la invoice sin cobro entero y la línea sin cobro en
   * ningún cheque activo, sin contar las filas que el mismo pedido saca.
   */
  async revalidateLines(
    ids: readonly number[],
    idDealerProvider: number,
    idDealer: number,
    removedIds: readonly number[],
  ): Promise<RejectedItem[]> {
    if (!ids.length) return []
    const ex = excludingSql('bw', removedIds)
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT r.id, r.id_statement, s.id_dealer, s.estado, s.full_nro, s.id_dealer_provider, i.full_nro AS wo_nro,
              ${wholeOnlySql('s')} AS whole_only,
              CASE WHEN s.statement_type IN ${WO_STATEMENT_TYPES_SQL} THEN (li.id IS NOT NULL AND isr.id IS NOT NULL)
                   ELSE (r.id_employee_work IS NULL) END AS live,
              (SELECT COUNT(*) FROM BILLING_WO_REL bw
                 JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = s.id_dealer_provider
                WHERE bw.id_statement = s.id${ex.sql}) AS whole_paid,
              (SELECT b.check_number FROM BILLING_WO_REL bw
                 JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = s.id_dealer_provider
                WHERE bw.id_statement_inv_rel = r.id${ex.sql} ORDER BY bw.id LIMIT 1) AS line_check,
              (SELECT COUNT(*) FROM BILLING_WO_REL bw
                 JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = s.id_dealer_provider
                WHERE bw.id_statement_inv_rel = r.id${ex.sql}) AS line_paid
         FROM INVOICE_STATEMENT_INV_REL r
         JOIN INVOICE_STATEMENT s ON s.id = r.id_statement
         LEFT JOIN INVOICE i ON i.id = r.id_invoice
         LEFT JOIN INVOICE li ON li.id = r.id_invoice AND li.estado = 1 AND li.id_dealer_provider = s.id_dealer_provider
         LEFT JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = li.id AND isr.id_service_invoice = r.id_invoice_service
        WHERE r.id IN (${sqlMarks(ids)}) AND s.id_dealer_provider = ? AND s.id_dealer = ?`,
      [...ex.params, ...ex.params, ...ex.params, ...ids, idDealerProvider, idDealer],
    )
    const byId = new Map(rows.map((r) => [num(r.id), r]))
    const out: RejectedItem[] = []
    for (const id of ids) {
      // La consulta trae solo las de la empresa y el dealer del cheque: una de afuera es igual que una que no existe (R2).
      const r = byId.get(id)
      const reject = (reason: ItemRejectReason, extra: Partial<RejectedItem> = {}) =>
        out.push({
          idStatement: r ? num(r.id_statement) : null,
          idStatementInvRel: id,
          reason,
          invoiceNumber: r ? String(r.full_nro ?? '') : null,
          woNumber: r && r.wo_nro != null ? String(r.wo_nro) : null,
          ...extra,
        })
      if (!r) reject('line_removed')
      else if (num(r.estado) !== 1) reject('invoice_deleted')
      // P10 otra vez, con el candado de la invoice tomado (R4): una Generic que entretanto sumó una ponchada con importe
      // ya no se cobra por línea.
      else if (num(r.whole_only) === 1) reject('whole_only')
      else if (num(r.live) !== 1) reject('line_removed')
      else if (num(r.whole_paid) > 0) reject('paid_whole')
      else if (num(r.line_paid) > 0) reject('paid_other_check', { checkNumber: r.line_check == null ? null : String(r.line_check) })
    }
    return out
  }

  /** `nro_billed` de las líneas de una invoice en este cheque, como legacy (D8): otros cheques activos + 1. */
  async nroBilledFor(idStatement: number, idBilling: number): Promise<number> {
    const rows: Array<{ n: unknown }> = await this.db.query('SELECT GET_COUNT_INVOICE_BILLED(?, ?) + 1 AS n', [idStatement, idBilling])
    return num(rows[0]?.n) || 1
  }
}
