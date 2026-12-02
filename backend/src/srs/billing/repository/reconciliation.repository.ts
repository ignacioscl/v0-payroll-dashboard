import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { sqlMarks } from '../../shared/mysql-result'
import { OpenInvoiceLineDto, OpenInvoiceRowDto, ReconciliationItemDto } from '../dto/reconciliation.dto'
import {
  appliedTotalSql,
  CHECK_VISIBLE_SQL,
  hasPaidLinesSql,
  LINE_AMOUNT_SQL,
  likeContains,
  lineJoinsSql,
  notFullyPaidSql,
  OPEN_LINE_JOINS_SQL,
  openLineConditionsSql,
  payStatusJoinSql,
  STATEMENT_TYPE_GENERIC,
  totalNotZeroSql,
  wholeOnlySql,
  wholePaidExistsSql,
  wholeTotalSql,
  WO_STATEMENT_TYPES_SQL,
} from '../reconciliation-sql'

/** El filtro ya validado de la lista de cheques. */
export type ReconciliationFilter = {
  idDealerProvider: number
  idDealer: number
  dateFrom: string | null
  dateTo: string | null
  checkNumber: string | null
  amount: number | null
  total: number | null
  status: 0 | 1 | null
  notes: string | null
}

/** Una fila de `BILLING` con lo aplicado. */
export type CheckRow = {
  id: number
  idDealer: number
  dealer: string
  checkNumber: string | null
  checkDate: string
  amount: number
  total: number
  status: number
  notes: string | null
  idAuthor: number
  author: string
  createdOn: string
}

/** Lo que piden las invoices abiertas: dealer, búsqueda y WO, y si se lee la tabla de estado. */
export type OpenInvoicesFilter = {
  idDealerProvider: number
  idDealer: number
  q: string | null
  wos: string[]
  readersEnabled: boolean
  /**
   * Con `false` (switch «Hide $0 invoices» prendido) no entran las invoices con Total $0.00, salvo con búsqueda o WO, o
   * si ya están en el cheque cargado. Obligatorio: cada lugar que arma el filtro decide.
   */
  includeZero: boolean
  /** El cheque abierto: lo que ya tiene sigue en la lista aunque esté cobrado (con su casilla tildada, como el mock). */
  idBilling?: number | null
  /** El rango de la barra (plan v7): el período de la invoice cae adentro, la misma regla que Invoices. */
  dateFrom?: string | null
  dateTo?: string | null
}

type Chunk = { sql: string; params: unknown[] }

function num(value: unknown): number {
  const v = Number(value)
  return Number.isFinite(v) ? v : 0
}

function str(value: unknown): string | null {
  return value == null ? null : String(value)
}

/** `DATE` como `YYYY-MM-DD` (mysql2 lo devuelve como `Date` o como texto según la configuración). */
function dateStr(value: unknown): string | null {
  if (value == null) return null
  if (value instanceof Date) {
    const y = value.getFullYear()
    const m = String(value.getMonth() + 1).padStart(2, '0')
    const d = String(value.getDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return String(value).slice(0, 10)
}

const round2 = (v: number) => Math.round(v * 100) / 100

/** La invoice `s` ya está en el cheque abierto (`?` = su id): entera o por alguna línea. */
const IN_CHECK_EXISTS_SQL = `EXISTS (SELECT 1 FROM BILLING_WO_REL bw
    LEFT JOIN INVOICE_STATEMENT_INV_REL r2 ON r2.id = bw.id_statement_inv_rel
   WHERE bw.id_billing = ? AND (bw.id_statement = s.id OR r2.id_statement = s.id))`

/**
 * La invoice `s` coincide con el filtro (`lineMatch`, sobre la línea `r`) por lo que ya tiene el cheque `idBilling`: una
 * línea suya en el cheque, o la invoice entera en el cheque con alguna línea que coincide (review de código R7).
 */
function inCheckMatchSql(lineMatch: Chunk, idBilling: number): Chunk {
  return {
    sql: `(EXISTS (SELECT 1 FROM BILLING_WO_REL bwm
                    JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bwm.id_statement_inv_rel AND r.id_statement = s.id
                    ${OPEN_LINE_JOINS_SQL}
                   WHERE bwm.id_billing = ? AND ${lineMatch.sql})
        OR (EXISTS (SELECT 1 FROM BILLING_WO_REL bwm WHERE bwm.id_billing = ? AND bwm.id_statement = s.id)
            AND EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL r ${OPEN_LINE_JOINS_SQL}
                         WHERE r.id_statement = s.id AND ${lineMatch.sql})))`,
    params: [idBilling, ...lineMatch.params, idBilling, ...lineMatch.params],
  }
}

const CHECK_SELECT = (applied: string) => `
  SELECT b.id, b.id_dealer, GET_DEALER_NAME_BY_PROVIDER(b.id_dealer_provider, b.id_dealer) AS dealer,
         b.check_number, b.fecha, b.amount, b.workflow, b.observation, b.id_autor, u.nombre AS author, b.fecha_alta,
         ${applied} AS applied
    FROM BILLING b
    JOIN usuarios u ON u.id_usuario = b.id_autor`

function toCheckRow(r: Record<string, unknown>): CheckRow {
  return {
    id: num(r.id),
    idDealer: num(r.id_dealer),
    dealer: str(r.dealer) ?? '',
    checkNumber: str(r.check_number),
    checkDate: dateStr(r.fecha) ?? '',
    amount: num(r.amount),
    total: round2(num(r.applied)),
    status: num(r.workflow),
    notes: str(r.observation),
    idAuthor: num(r.id_autor),
    author: str(r.author) ?? '',
    createdOn: dateStr(r.fecha_alta) ?? '',
  }
}

/**
 * Las condiciones de la lista de cheques (T4): todo como parámetro, acotado a la empresa y al dealer. La búsqueda por
 * Check # es «contiene», como el historial de legacy (`binvoice_modal_recon.html:37`); Amount, Total y Status, iguales.
 */
export function buildCheckListWhere(f: ReconciliationFilter): Chunk {
  const parts = ['b.id_dealer_provider = ?', 'b.id_dealer = ?', CHECK_VISIBLE_SQL]
  const params: unknown[] = [f.idDealerProvider, f.idDealer]
  if (f.dateFrom) {
    parts.push('b.fecha >= ?')
    params.push(f.dateFrom)
  }
  if (f.dateTo) {
    // BILLING.fecha es DATE: `<=` incluye el día entero (mysql-date-ranges).
    parts.push('b.fecha <= ?')
    params.push(f.dateTo)
  }
  if (f.checkNumber) {
    parts.push("b.check_number LIKE ? ESCAPE '\\\\'")
    params.push(likeContains(f.checkNumber))
  }
  if (f.amount != null) {
    parts.push('b.amount = ?')
    params.push(f.amount.toFixed(2))
  }
  if (f.status != null) {
    parts.push('b.workflow = ?')
    params.push(f.status)
  }
  if (f.notes) {
    parts.push("b.observation LIKE ? ESCAPE '\\\\'")
    params.push(likeContains(f.notes))
  }
  if (f.total != null) {
    parts.push(`CAST(${appliedTotalSql('b.id')} AS DECIMAL(14,2)) = ?`)
    params.push(f.total.toFixed(2))
  }
  return { sql: parts.join(' AND '), params }
}

/**
 * Billing › Reconciliations, la lectura (plans/plan-reconciliations-v0, T4). SQL crudo con funciones de la base (la
 * excepción de `typeorm-crud-no-raw-sql.mdc`) sobre la **conexión principal**: lo que corre dentro de la transacción de
 * la conciliación (la revalidación, los totales después de grabar) va por la misma conexión. Toda consulta va acotada a
 * la empresa de la sesión.
 */
@Injectable()
export class ReconciliationRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  // ------------------------------------------------------------------ lista de cheques

  async list(f: ReconciliationFilter, page: number, pageSize: number): Promise<{ rows: CheckRow[]; hasMore: boolean }> {
    const where = buildCheckListWhere(f)
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `${CHECK_SELECT(appliedTotalSql('b.id'))}
       WHERE ${where.sql}
       ORDER BY b.fecha DESC, b.id DESC
       LIMIT ?, ?`,
      [...where.params, (page - 1) * pageSize, pageSize + 1],
    )
    return { rows: rows.slice(0, pageSize).map(toCheckRow), hasMore: rows.length > pageSize }
  }

  async summary(f: ReconciliationFilter): Promise<{ checks: number; pending: number; withBalance: number; amount: number; total: number }> {
    const where = buildCheckListWhere(f)
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT COUNT(*) AS checks, COALESCE(SUM(x.workflow = 0), 0) AS pending,
              COALESCE(SUM(ROUND(x.amount - x.applied, 2) <> 0), 0) AS with_balance,
              COALESCE(SUM(x.amount), 0) AS amount, COALESCE(SUM(x.applied), 0) AS total
         FROM (SELECT b.workflow, IFNULL(b.amount, 0) AS amount, ${appliedTotalSql('b.id')} AS applied
                 FROM BILLING b
                WHERE ${where.sql}) x`,
      where.params,
    )
    const r = rows[0] ?? {}
    return {
      checks: num(r.checks),
      pending: num(r.pending),
      withBalance: num(r.with_balance),
      amount: round2(num(r.amount)),
      total: round2(num(r.total)),
    }
  }

  // ------------------------------------------------------------------ un cheque

  /** Un cheque de la empresa, activo y total (D19). `null` si no es de la empresa, está borrado o es un parcial. */
  async findCheck(id: number, idDealerProvider: number): Promise<CheckRow | null> {
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `${CHECK_SELECT(appliedTotalSql('b.id'))}
       WHERE b.id = ? AND b.id_dealer_provider = ? AND ${CHECK_VISIBLE_SQL}`,
      [id, idDealerProvider],
    )
    return rows[0] ? toCheckRow(rows[0]) : null
  }

  /** El dealer de un cheque de la empresa (D15), sin candado: para saber qué alcance revisar y qué dealer bloquear. */
  async checkDealer(id: number, idDealerProvider: number): Promise<number | null> {
    const rows: Array<{ id_dealer: unknown }> = await this.db.query(
      `SELECT b.id_dealer FROM BILLING b WHERE b.id = ? AND b.id_dealer_provider = ? AND ${CHECK_VISIBLE_SQL}`,
      [id, idDealerProvider],
    )
    return rows[0] ? num(rows[0].id_dealer) : null
  }

  async countItems(idBilling: number): Promise<number> {
    const rows: Array<{ c: unknown }> = await this.db.query(
      'SELECT COUNT(*) AS c FROM BILLING_WO_REL WHERE id_billing = ?',
      [idBilling],
    )
    return num(rows[0]?.c)
  }

  async appliedTotal(idBilling: number): Promise<number> {
    const rows: Array<{ t: unknown }> = await this.db.query(`SELECT ${appliedTotalSql('?')} AS t`, [idBilling, idBilling])
    return round2(num(rows[0]?.t))
  }

  /**
   * Las filas del cheque («In this check»), paginadas en el servidor. Las columnas de legacy (`loadWoInvRel`,
   * `BillingDao.php:274-395`): Invoice #, WO #, Date From-To, Services, Subtotal, Discount (informativo) y Total. La
   * invoice entera con su total; la línea con `LINE_AMOUNT_SQL`, el mismo importe que suma lo aplicado.
   */
  async items(
    idBilling: number,
    idDealerProvider: number,
    page: number,
    pageSize: number,
  ): Promise<{ rows: ReconciliationItemDto[]; hasMore: boolean; invoiceDealer: Map<number, number> }> {
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT * FROM (
         SELECT bw.id, 'invoice' AS kind, s.id AS id_statement, NULL AS id_statement_inv_rel, s.full_nro AS invoice_nro,
                s.statement_type, NULL AS wo_nro, s.fecha_desde, s.fecha_hasta,
                CASE WHEN s.statement_type = ${STATEMENT_TYPE_GENERIC} THEN s.invoice_service_sel_rel ELSE NULL END AS services,
                CASE WHEN s.estado = 1 THEN GET_SUBTOTAL_BY_STATEMENT(s.id, NULL) ELSE 0 END AS subtotal,
                CASE WHEN s.estado = 1 THEN ${wholeTotalSql('s')} ELSE 0 END AS total,
                NULL AS lista, bw.nro_billed, s.id_dealer AS invoice_dealer
           FROM BILLING_WO_REL bw
           JOIN BILLING b ON b.id = bw.id_billing AND b.id_dealer_provider = ?
           JOIN INVOICE_STATEMENT s ON s.id = bw.id_statement
          WHERE bw.id_billing = ?
         UNION ALL
         SELECT bw.id, 'line', ls.id, lr.id, ls.full_nro, ls.statement_type, wo.full_nro, ls.fecha_desde, ls.fecha_hasta,
                CASE WHEN lr.id_employee_work IS NOT NULL THEN emp.nombre
                     WHEN ls.statement_type = ${STATEMENT_TYPE_GENERIC} THEN COALESCE(NULLIF(lr.description, ''), svc.nombre, ls.invoice_service_sel_rel)
                     ELSE svc.nombre END,
                ${LINE_AMOUNT_SQL}, ${LINE_AMOUNT_SQL}, ${LINE_AMOUNT_SQL}, bw.nro_billed, ls.id_dealer
           FROM BILLING_WO_REL bw
           JOIN BILLING b ON b.id = bw.id_billing AND b.id_dealer_provider = ?
           ${lineJoinsSql('bw.id_statement_inv_rel')}
           LEFT JOIN INVOICE wo ON wo.id = lr.id_invoice
           LEFT JOIN INVOICE_SERVICE svc ON svc.id = lr.id_invoice_service
           LEFT JOIN usuarios emp ON emp.id_usuario = ltew.id_author
          WHERE bw.id_billing = ?
       ) t
       ORDER BY t.invoice_nro, t.wo_nro, t.id
       LIMIT ?, ?`,
      [idDealerProvider, idBilling, idDealerProvider, idBilling, (page - 1) * pageSize, pageSize + 1],
    )
    const pageRows = rows.slice(0, pageSize)
    const discounts = await this.informativeDiscounts(pageRows, idDealerProvider)
    return {
      rows: pageRows.map((r) => ({
        id: num(r.id),
        kind: r.kind === 'invoice' ? 'invoice' : 'line',
        idStatement: num(r.id_statement),
        idStatementInvRel: r.id_statement_inv_rel == null ? null : num(r.id_statement_inv_rel),
        invoiceNumber: str(r.invoice_nro) ?? '',
        statementType: num(r.statement_type),
        woNumber: str(r.wo_nro),
        dateFrom: dateStr(r.fecha_desde),
        dateTo: dateStr(r.fecha_hasta),
        services: str(r.services),
        subtotal: round2(num(r.subtotal)),
        discount: discounts.get(num(r.id)) ?? null,
        total: round2(num(r.total)),
        nroBilled: num(r.nro_billed),
      })),
      hasMore: rows.length > pageSize,
      // El dealer de la invoice de cada fila: un cheque viejo puede tener una de otro dealer (review de código R3).
      invoiceDealer: new Map(pageRows.map((r) => [num(r.id), num(r.invoice_dealer)])),
    }
  }

  /**
   * El Discount informativo de la tabla del cheque, como legacy (`setDiscountInformativo`, `BillingDao.php:403-447`): el
   * descuento de la invoice en plata (subtotal − total) y la parte de la fila (su precio de lista × descuento ÷
   * subtotal, con el tax si es Generic); en un cobro entero, el descuento entero. No se suma a nada.
   */
  private async informativeDiscounts(rows: Array<Record<string, unknown>>, idDealerProvider: number): Promise<Map<number, number>> {
    const out = new Map<number, number>()
    const sids = [...new Set(rows.map((r) => num(r.id_statement)).filter((v) => v > 0))]
    if (!sids.length) return out
    const inv: Array<Record<string, unknown>> = await this.db.query(
      `SELECT s.id, s.statement_type, s.tax, GET_SUBTOTAL_BY_STATEMENT(s.id, NULL) AS sub, ${wholeTotalSql('s')} AS tot
         FROM INVOICE_STATEMENT s
        WHERE s.id IN (${sqlMarks(sids)}) AND s.id_dealer_provider = ? AND IFNULL(s.discount, 0) <> 0`,
      [...sids, idDealerProvider],
    )
    const byId = new Map(inv.map((x) => [num(x.id), x]))
    for (const r of rows) {
      const x = byId.get(num(r.id_statement))
      if (!x) continue
      const desc = round2(num(x.sub) - num(x.tot))
      if (desc === 0) continue
      if (r.kind === 'invoice') {
        out.set(num(r.id), desc)
        continue
      }
      let base = num(r.lista)
      if (num(x.statement_type) === STATEMENT_TYPE_GENERIC) base = base * (1 + num(x.tax) / 100)
      out.set(num(r.id), num(x.sub) !== 0 ? round2((base * desc) / num(x.sub)) : 0)
    }
    return out
  }

  // ------------------------------------------------------------------ invoices abiertas

  /**
   * Las condiciones de «Open invoices» (D21): del dealer y la empresa, activas, sin pagar enteras y con al menos una
   * partida por conciliar. Con búsqueda o WO, solo las que coinciden: el número de invoice o su PO / RO, o una línea
   * cuya WO coincida (WO #, VIN / Stock #, PO / RO). Una TTK con líneas cobradas por empleado no tiene nada para tildar
   * en PRO (P10) y no se ofrece.
   */
  openWhere(f: OpenInvoicesFilter): Chunk & { lineMatch: Chunk; invoiceMatch: Chunk } {
    const params: unknown[] = [f.idDealerProvider, f.idDealer]
    const lineMatch = this.lineMatchSql(f)
    const invoiceMatch = this.invoiceMatchSql(f)
    let open = `${notFullyPaidSql(f.readersEnabled)}
      AND NOT ${wholePaidExistsSql('s.id', 's.id_dealer_provider')}
      AND NOT (${wholeOnlySql('s')} AND ${hasPaidLinesSql('s')})
      AND EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL r ${OPEN_LINE_JOINS_SQL} WHERE ${openLineConditionsSql()})`
    // «Hide $0 invoices»: dentro de `open`, así lo que ya está en el cheque cargado sigue entrando por
    // `IN_CHECK_EXISTS_SQL`; al final, para que la función corra sobre menos filas. Con búsqueda o WO no se oculta.
    if (!f.includeZero && !f.q && !f.wos.length) open += `\n      AND ${totalNotZeroSql('s')}`
    let sql = `s.id_dealer_provider = ? AND s.id_dealer = ? AND s.estado = 1`
    if (f.idBilling != null) {
      sql += ` AND ((${open}) OR ${IN_CHECK_EXISTS_SQL})`
      params.push(f.idBilling)
    } else {
      sql += ` AND ${open}`
    }
    if (f.dateFrom) {
      sql += ' AND s.fecha_desde >= ?'
      params.push(f.dateFrom)
    }
    if (f.dateTo) {
      sql += ' AND s.fecha_hasta <= ?'
      params.push(f.dateTo)
    }
    if (f.wos.length || f.q) {
      // La invoice coincide por su número / PO / RO (sin WO pedidas), o por una línea abierta que coincide. Lo que ya
      // está en el cheque abierto coincide por su número.
      const byInvoice = f.wos.length ? null : invoiceMatch
      // Con el cheque cargado, lo que ya tiene también coincide (review de código R7): si no, una WO recién tildada
      // desaparecía de la lista bajo su propio filtro y no se podía destildar.
      const inCheck = f.idBilling != null ? inCheckMatchSql(lineMatch, f.idBilling) : null
      sql += ` AND (${byInvoice ? `${byInvoice.sql} OR ` : ''}EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL r ${OPEN_LINE_JOINS_SQL}
                 WHERE ${openLineConditionsSql(`AND ${lineMatch.sql}`)})${inCheck ? ` OR ${inCheck.sql}` : ''})`
      if (byInvoice) params.push(...byInvoice.params)
      params.push(...lineMatch.params)
      if (inCheck) params.push(...inCheck.params)
    }
    return { sql, params, lineMatch, invoiceMatch }
  }

  /** La invoice coincide con la búsqueda por su número, su PO o su RO. */
  private invoiceMatchSql(f: OpenInvoicesFilter): Chunk {
    if (!f.q) return { sql: '1', params: [] }
    return {
      sql: "(s.full_nro LIKE ? ESCAPE '\\\\' OR s.po = ? OR s.ro = ?)",
      params: [likeContains(f.q), f.q, f.q],
    }
  }

  /**
   * Una línea `r` (WO `i`, auto `c`) coincide con el filtro: su WO está entre las pedidas (`full_nro` o `wo_nro`, como
   * Invoices) y, con búsqueda, su WO #, VIN / Stock # (contiene) o PO / RO (igual).
   */
  private lineMatchSql(f: Pick<OpenInvoicesFilter, 'q' | 'wos'>): Chunk {
    const parts: string[] = []
    const params: unknown[] = []
    if (f.wos.length) {
      parts.push(`(${f.wos.map(() => '(i.full_nro = ? OR i.wo_nro = ?)').join(' OR ')})`)
      for (const wo of f.wos) params.push(wo, wo)
    }
    if (f.q) {
      const like = likeContains(f.q)
      parts.push(
        `(i.full_nro LIKE ? ESCAPE '\\\\' OR i.stock_number LIKE ? ESCAPE '\\\\' OR c.vin LIKE ? ESCAPE '\\\\'
          OR i.ro = ? OR i.po = ?${f.wos.length ? '' : " OR s.full_nro LIKE ? ESCAPE '\\\\' OR s.po = ? OR s.ro = ?"})`,
      )
      params.push(like, like, like, f.q, f.q)
      if (!f.wos.length) params.push(like, f.q, f.q)
    }
    return { sql: parts.length ? parts.join(' AND ') : '1', params }
  }

  async openInvoices(f: OpenInvoicesFilter, page: number, pageSize: number): Promise<{ rows: OpenInvoiceRowDto[]; hasMore: boolean; count: number }> {
    const where = this.openWhere(f)
    const countRows: Array<{ c: unknown }> = await this.db.query(
      `SELECT COUNT(*) AS c FROM INVOICE_STATEMENT s ${payStatusJoinSql(f.readersEnabled)} WHERE ${where.sql}`,
      where.params,
    )
    const count = num(countRows[0]?.c)
    if (!count) return { rows: [], hasMore: false, count }
    const ids: Array<Record<string, unknown>> = await this.db.query(
      `SELECT s.id, ${where.invoiceMatch.sql} AS by_invoice
         FROM INVOICE_STATEMENT s ${payStatusJoinSql(f.readersEnabled)}
        WHERE ${where.sql}
        ORDER BY s.fecha_desde DESC, s.id DESC
        LIMIT ?, ?`,
      [...where.invoiceMatch.params, ...where.params, (page - 1) * pageSize, pageSize + 1],
    )
    const pageIds = ids.slice(0, pageSize)
    if (!pageIds.length) return { rows: [], hasMore: false, count }
    const byInvoice = new Map(pageIds.map((r) => [num(r.id), num(r.by_invoice) === 1]))
    const sids = pageIds.map((r) => num(r.id))
    const detail: Array<Record<string, unknown>> = await this.db.query(
      `SELECT s.id, s.full_nro, s.statement_type, s.fecha_desde, s.fecha_hasta,
              ${wholeTotalSql('s')} AS total,
              GET_STATEMENT_ROW_AMOUNTS(s.id_dealer_provider, s.id, 1, NULL, NULL) AS open_json,
              ${hasPaidLinesSql('s')} AS has_paid_lines,
              ${wholeOnlySql('s')} AS whole_only,
              (SELECT MIN(bw.id) FROM BILLING_WO_REL bw WHERE bw.id_billing = ? AND bw.id_statement = s.id) AS whole_rel,
              (SELECT COUNT(*) FROM BILLING_WO_REL bw JOIN INVOICE_STATEMENT_INV_REL r2 ON r2.id = bw.id_statement_inv_rel
                WHERE bw.id_billing = ? AND r2.id_statement = s.id) AS lines_in_check
         FROM INVOICE_STATEMENT s
        WHERE s.id IN (${sqlMarks(sids)}) AND s.id_dealer_provider = ?`,
      [f.idBilling ?? 0, f.idBilling ?? 0, ...sids, f.idDealerProvider],
    )
    const byId = new Map(detail.map((d) => [num(d.id), d]))
    const rows: OpenInvoiceRowDto[] = []
    for (const sid of sids) {
      const d = byId.get(sid)
      if (!d) continue
      const total = round2(num(d.total))
      let open = 0
      try {
        open = round2(num(JSON.parse(String(d.open_json ?? '{}')).total))
      } catch {
        open = 0
      }
      const wholeOnly = num(d.whole_only) === 1
      const wholeRel = d.whole_rel == null ? null : num(d.whole_rel)
      const inThisCheck: OpenInvoiceRowDto['inThisCheck'] = wholeRel != null ? 'whole' : num(d.lines_in_check) > 0 ? 'lines' : null
      rows.push({
        idStatement: sid,
        invoiceNumber: str(d.full_nro) ?? '',
        statementType: num(d.statement_type),
        dateFrom: dateStr(d.fecha_desde),
        dateTo: dateStr(d.fecha_hasta),
        total,
        alreadyPaid: round2(Math.max(total - open, 0)),
        open,
        hasPaidLines: num(d.has_paid_lines) === 1,
        wholeOnly,
        linesOnly: !wholeOnly && (f.wos.length > 0 || (!!f.q && !byInvoice.get(sid))),
        inThisCheck,
        idBillingWoRel: wholeRel,
      })
    }
    return { rows, hasMore: ids.length > pageSize, count }
  }

  /** WO del filtro que no están en ninguna invoice abierta del dealer (§2 fila 11). */
  async missingWos(f: OpenInvoicesFilter): Promise<string[]> {
    if (!f.wos.length) return []
    const where = this.openWhere({ ...f, q: null, idBilling: null })
    const found: Array<{ full_nro: unknown; wo_nro: unknown }> = await this.db.query(
      `SELECT DISTINCT i.full_nro, i.wo_nro
         FROM INVOICE_STATEMENT s ${payStatusJoinSql(f.readersEnabled)}
         JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
         ${OPEN_LINE_JOINS_SQL}
        WHERE ${where.sql} AND ${openLineConditionsSql(`AND ${where.lineMatch.sql}`)}`,
      [...where.params, ...where.lineMatch.params],
    )
    // Lo que ya está en el cheque cargado tampoco falta (R7): el mismo universo que la lista.
    if (f.idBilling != null) {
      const inCheck = inCheckMatchSql(where.lineMatch, f.idBilling)
      found.push(
        ...((await this.db.query(
          `SELECT DISTINCT i.full_nro, i.wo_nro
             FROM INVOICE_STATEMENT s
             JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
             ${OPEN_LINE_JOINS_SQL}
            WHERE s.id_dealer_provider = ? AND s.id_dealer = ? AND s.estado = 1 AND ${inCheck.sql} AND ${where.lineMatch.sql}`,
          [f.idDealerProvider, f.idDealer, ...inCheck.params, ...where.lineMatch.params],
        )) as typeof found),
      )
    }
    const present = new Set<string>()
    for (const r of found) {
      if (r.full_nro != null) present.add(String(r.full_nro))
      if (r.wo_nro != null) present.add(String(r.wo_nro))
    }
    return f.wos.filter((wo) => !present.has(wo))
  }

  /**
   * Las líneas de una invoice abierta del dealer, con su estado de cobro: abierta, en este cheque o cobrada en otro
   * (con su Check #). De WO, las líneas vivas con Department y Service; de Generic sin horas, las líneas libres. Con el
   * filtro de WO o la búsqueda, solo las que coinciden. Mismo criterio de partida que `openLineConditionsSql`, sin la
   * condición de «sin cobro»: las cobradas se muestran, deshabilitadas.
   */
  async openInvoiceLines(
    idStatement: number,
    idDealer: number,
    idDealerProvider: number,
    idBilling: number | null,
    lineFilter: { q: string | null; wos: string[] },
  ): Promise<OpenInvoiceLineDto[] | null> {
    const head: Array<Record<string, unknown>> = await this.db.query(
      `SELECT s.id, ${wholeOnlySql('s')} AS whole_only FROM INVOICE_STATEMENT s
        WHERE s.id = ? AND s.id_dealer = ? AND s.id_dealer_provider = ? AND s.estado = 1`,
      [idStatement, idDealer, idDealerProvider],
    )
    if (!head.length) return null
    if (num(head[0].whole_only) === 1) return []
    // La invoice cobrada entera: todas sus líneas están cobradas por ese cheque (review de código R6). Antes salían
    // «open» y «Select all shown» las mandaba, y el servidor rechazaba el lote entero.
    const whole: Array<Record<string, unknown>> = await this.db.query(
      `SELECT b.id AS id_billing, b.check_number FROM BILLING_WO_REL bw
         JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = ?
        WHERE bw.id_statement = ? ORDER BY bw.id LIMIT 1`,
      [idDealerProvider, idStatement],
    )
    const wholeBilling = whole.length ? num(whole[0].id_billing) : null
    const wholeCheck = whole.length ? str(whole[0].check_number) : null
    const match = this.lineMatchSql({ q: lineFilter.q, wos: lineFilter.wos })
    const rows: Array<Record<string, unknown>> = await this.db.query(
      `SELECT r.id, i.full_nro AS wo_nro, c.vin, i.stock_number, d.nombre AS department,
              CASE WHEN s.statement_type = ${STATEMENT_TYPE_GENERIC} THEN COALESCE(NULLIF(r.description, ''), svc.nombre)
                   ELSE svc.nombre END AS service,
              CASE WHEN s.statement_type = ${STATEMENT_TYPE_GENERIC} THEN IFNULL(r.amount, 0) * IFNULL(r.generic_qty, 1)
                   ELSE isr.price * IFNULL(isr.qty, 1) END AS amount,
              paid.id_billing AS paid_billing, paid.check_number AS paid_check, paid.bwr_id
         FROM INVOICE_STATEMENT s
         JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
         ${OPEN_LINE_JOINS_SQL}
         LEFT JOIN INVOICE_SERVICE svc ON svc.id = r.id_invoice_service
         LEFT JOIN DEPARTMENT d ON d.id = svc.id_department
         LEFT JOIN (
           SELECT bw.id_statement_inv_rel, MIN(bw.id) AS bwr_id, MIN(b.id) AS id_billing, MIN(b.check_number) AS check_number
             FROM BILLING_WO_REL bw
             JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 AND b.id_dealer_provider = ?
             JOIN INVOICE_STATEMENT_INV_REL x ON x.id = bw.id_statement_inv_rel AND x.id_statement = ?
            GROUP BY bw.id_statement_inv_rel
         ) paid ON paid.id_statement_inv_rel = r.id
        WHERE s.id = ? AND IFNULL(r.only_timecard, 0) = 0 AND r.id_employee_work IS NULL
          AND ((s.statement_type IN ${WO_STATEMENT_TYPES_SQL} AND isr.id IS NOT NULL) OR s.statement_type = ${STATEMENT_TYPE_GENERIC})
          AND ${match.sql}
        ORDER BY i.full_nro, svc.nombre, r.id`,
      [idDealerProvider, idStatement, idStatement, ...match.params],
    )
    return rows.map((r) => {
      const paidBilling = wholeBilling ?? (r.paid_billing == null ? null : num(r.paid_billing))
      const state: OpenInvoiceLineDto['state'] =
        paidBilling == null ? 'open' : idBilling != null && paidBilling === idBilling ? 'this_check' : 'other_check'
      return {
        idStatementInvRel: num(r.id),
        woNumber: str(r.wo_nro),
        vin: str(r.vin),
        stockNumber: str(r.stock_number),
        department: str(r.department),
        service: str(r.service),
        amount: round2(num(r.amount)),
        state,
        checkNumber: state === 'open' ? null : wholeBilling != null ? wholeCheck : str(r.paid_check),
        // Cobrada por la invoice entera: no tiene fila propia en el cheque (null); destildarla reemplaza la entera.
        idBillingWoRel: state === 'this_check' && wholeBilling == null ? num(r.bwr_id) : null,
      }
    })
  }
}
