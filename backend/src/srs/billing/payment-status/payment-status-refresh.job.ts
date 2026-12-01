import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { emptyJobResult, JobContext, JobForm, JobHandler, JobResult } from '../../../jobs/job.interface'
import { sqlMarks } from '../../shared/mysql-result'
import { PaymentStatusWriter } from './payment-status.writer'

export const PAYMENT_STATUS_REFRESH_JOB = 'payment-status-refresh'

/** Anotaciones que se leen por vuelta (§7.4). */
export const PENDING_BATCH = 500
/** Invoices por transacción (§7.4). */
export const STATEMENT_BATCH = 200
/** Tiempo máximo de una corrida: el cron la dispara cada minuto y el lock del runner saltea la que se superpone. */
export const RUN_BUDGET_MS = 50_000

/** Una fila de `PAY_STATUS_PENDING`: una sola de las claves viene con valor (la de su trigger, migration 038). */
export type PendingAnnotation = {
  id: number
  idStatement: number | null
  idStatementInvRel: number | null
  idBilling: number | null
  idInvoice: number | null
  idEmployeeWork: number | null
}

function n(value: unknown): number | null {
  if (value == null) return null
  const v = Number(value)
  return Number.isFinite(v) ? v : null
}

/** Arma, para cada clave, las invoices a las que lleva (`clave → ids`) a partir de las filas `{ k, sid }`. */
function groupBy(rows: Array<{ k: unknown; sid: unknown }>): Map<number, number[]> {
  const out = new Map<number, number[]>()
  for (const r of rows) {
    const k = Number(r.k)
    const sid = Number(r.sid)
    if (!Number.isFinite(sid) || sid < 1) continue
    const list = out.get(k) ?? []
    list.push(sid)
    out.set(k, list)
  }
  return out
}

/**
 * Las tandas de una corrida (§7.4): ids de invoices de a `STATEMENT_BATCH`, por id ascendente, y en cada una las
 * anotaciones que quedan **todas** resueltas al terminarla (la última tanda que contiene una de sus invoices).
 */
export function planBatches(
  resolved: ReadonlyMap<number, readonly number[]>,
  size = STATEMENT_BATCH,
): Array<{ statements: number[]; doneAnnotations: number[] }> {
  const all = [...new Set([...resolved.values()].flat())].sort((a, b) => a - b)
  const batchOf = new Map<number, number>()
  const batches: Array<{ statements: number[]; doneAnnotations: number[] }> = []
  for (let i = 0; i < all.length; i += size) {
    const statements = all.slice(i, i + size)
    statements.forEach((sid) => batchOf.set(sid, batches.length))
    batches.push({ statements, doneAnnotations: [] })
  }
  for (const [annotation, sids] of resolved) {
    if (!sids.length) continue
    const last = Math.max(...sids.map((sid) => batchOf.get(sid)!))
    batches[last].doneAnnotations.push(annotation)
  }
  return batches
}

/**
 * `payment-status-refresh` (plans/plan-reconciliations-v0 §7.4, T15): consume las anotaciones que dejan los triggers de
 * la migration 038 y recalcula `INVOICE_STATEMENT_PAY_STATUS`. Corre cada minuto (`jobs.cron.ts`).
 *
 * - Lee hasta `PENDING_BATCH` anotaciones y guarda sus ids exactos.
 * - Convierte cada una en sus invoices con consultas sobre filas que **siguen existiendo**. La que da cero invoices (el
 *   servicio de una WO sin facturar) se borra ahí mismo: no tiene nada que actualizar.
 * - Recalcula de a `STATEMENT_BATCH` invoices, cada tanda en su transacción con el candado primero
 *   (`PaymentStatusWriter.refreshBatchTx`). Una anotación se borra con la última tanda que la termina: si el job se cae
 *   a mitad, sigue en la tabla y la corrida siguiente la procesa entera (es idempotente).
 *
 * `dryRun` calcula qué haría sin escribir; `force` no aplica (se acepta y se ignora). Escribe solo su tabla de resultado
 * y la de anotaciones, nunca una tabla de legacy (regla worker-jobs).
 */
@Injectable()
export class PaymentStatusRefreshJob implements JobHandler<Record<string, unknown>> {
  readonly name = PAYMENT_STATUS_REFRESH_JOB
  readonly form: JobForm = { label: 'Invoice payment status', fields: [] }

  constructor(
    private readonly writer: PaymentStatusWriter,
    @InjectDataSource() private readonly db: DataSource,
  ) {}

  async run(_payload: Record<string, unknown>, ctx: JobContext): Promise<JobResult> {
    const result = emptyJobResult()
    const started = Date.now()
    let rounds = 0
    let invoices = 0
    let emptyAnnotations = 0
    while (Date.now() - started < RUN_BUDGET_MS) {
      const pending = await this.readPending()
      if (!pending.length) break
      rounds++
      result.itemsTotal += pending.length
      const resolved = await this.resolve(pending)
      const empty = [...resolved].filter(([, sids]) => !sids.length).map(([id]) => id)
      emptyAnnotations += empty.length
      if (ctx.dryRun) {
        invoices += new Set([...resolved.values()].flat()).size
        result.itemsSkipped += pending.length
        break
      }
      if (empty.length) await this.writer.deleteAnnotations(empty)
      for (const batch of planBatches(resolved)) {
        invoices += await this.writer.refreshBatchTx(batch.statements, batch.doneAnnotations)
      }
      result.itemsChanged += pending.length
    }
    result.summary = { rounds, annotations: result.itemsTotal, emptyAnnotations, invoices, ms: Date.now() - started }
    if (result.itemsTotal > 0) await ctx.log('info', 'anotaciones procesadas', result.summary)
    return result
  }

  private async readPending(): Promise<PendingAnnotation[]> {
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT id, id_statement, id_statement_inv_rel, id_billing, id_invoice, id_employee_work
         FROM PAY_STATUS_PENDING ORDER BY id LIMIT ?`,
      [PENDING_BATCH],
    )
    return rows.map((r) => ({
      id: Number(r.id),
      idStatement: n(r.id_statement),
      idStatementInvRel: n(r.id_statement_inv_rel),
      idBilling: n(r.id_billing),
      idInvoice: n(r.id_invoice),
      idEmployeeWork: n(r.id_employee_work),
    }))
  }

  /** Anotación → invoices (§7.3). Las claves que no son `id_statement` se buscan en filas que siguen existiendo. */
  async resolve(pending: readonly PendingAnnotation[]): Promise<Map<number, number[]>> {
    const keys = (pick: (p: PendingAnnotation) => number | null) =>
      [...new Set(pending.map(pick).filter((v): v is number => v != null))]
    const byRel = await this.lookup(
      keys((p) => p.idStatementInvRel),
      (marks) => `SELECT id AS k, id_statement AS sid FROM INVOICE_STATEMENT_INV_REL WHERE id IN (${marks})`,
    )
    const byBilling = await this.lookup(
      keys((p) => p.idBilling),
      (marks) => `SELECT DISTINCT bw.id_billing AS k, COALESCE(bw.id_statement, r.id_statement) AS sid
                    FROM BILLING_WO_REL bw
                    LEFT JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bw.id_statement_inv_rel
                   WHERE bw.id_billing IN (${marks})`,
    )
    const byInvoice = await this.lookup(
      keys((p) => p.idInvoice),
      (marks) => `SELECT DISTINCT id_invoice AS k, id_statement AS sid FROM INVOICE_STATEMENT_INV_REL
                   WHERE id_invoice IN (${marks})`,
    )
    const byWork = await this.lookup(
      keys((p) => p.idEmployeeWork),
      (marks) => `SELECT DISTINCT id_employee_work AS k, id_statement AS sid FROM INVOICE_STATEMENT_INV_REL
                   WHERE id_employee_work IN (${marks})`,
    )
    const out = new Map<number, number[]>()
    for (const p of pending) {
      let sids: number[] = []
      if (p.idStatement != null) sids = [p.idStatement]
      else if (p.idStatementInvRel != null) sids = byRel.get(p.idStatementInvRel) ?? []
      else if (p.idBilling != null) sids = byBilling.get(p.idBilling) ?? []
      else if (p.idInvoice != null) sids = byInvoice.get(p.idInvoice) ?? []
      else if (p.idEmployeeWork != null) sids = byWork.get(p.idEmployeeWork) ?? []
      out.set(p.id, [...new Set(sids)])
    }
    return out
  }

  private async lookup(ids: number[], sql: (marks: string) => string): Promise<Map<number, number[]>> {
    if (!ids.length) return new Map()
    const rows: Array<{ k: unknown; sid: unknown }> = await this.db.query(sql(sqlMarks(ids)), ids)
    return groupBy(rows)
  }
}
