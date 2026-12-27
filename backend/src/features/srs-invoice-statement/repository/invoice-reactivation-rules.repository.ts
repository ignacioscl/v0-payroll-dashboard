import { Injectable } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { woServiceOnActiveInvoiceSql, punchOnActiveInvoiceSql } from 'src/srs/billing/active-invoice-lines-sql'
import { TTK_PUNCH_AMOUNT_SQL } from 'src/srs/billing/ttk-punch-amount-sql'
import { sqlMarks } from 'src/srs/shared/mysql-result'
import {
  FreeLineState,
  GenericLogSnapshot,
  InvoiceHeaderState,
  InvoiceState,
  PunchState,
  WoServiceState,
  WoState,
} from '../service/invoice-reactivation-diff'

const STATEMENT_TYPE_INDIVIDUAL = 1
const STATEMENT_TYPE_GENERIC = 6
export const LOG_INVOICE_DELETED = 'Invoice deleted'
export const LOG_INVOICE_REACTIVATED = 'Invoice reactivated'

export type ScopedStatement = {
  id: number
  fullNro: string
  idDealer: number
  statementType: number
  active: boolean
  header: InvoiceHeaderState & { total: number }
  /** El descuento en plata (subtotal − total). */
  discountAmount: number
  hasPayment: boolean
}

/** Qué eliminación es la vigente: la foto (si es de esta) o su fila en el Log. */
export type Deletion = { idSnapshot: number | null; idLog: number | null; deletedAt: string | null }

export type WoOnActiveInvoice = {
  idInvoice: number
  idService: number
  idStatement: number
  statementType: number
  wo: string
  service: string
  invoice: string
}

export type PunchCorrection = {
  idEmployeeWork: number
  before: Pick<PunchState, 'punchIn' | 'punchOut' | 'breakStart' | 'breakEnd'>
  now: Pick<PunchState, 'punchIn' | 'punchOut' | 'breakStart' | 'breakEnd'>
}

type Row = Record<string, unknown>

const str = (v: unknown): string | null => (v == null ? null : String(v))
const num = (v: unknown): number | null => (v == null || v === '' ? null : Number(v))
/** Un `timestamp` o `datetime` como lo guarda la base, sin pasar por la zona horaria de Node. */
const at = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%d %H:%i:%s')`
const day = (column: string) => `DATE_FORMAT(${column}, '%Y-%m-%d')`

function header(r: Row): InvoiceHeaderState {
  return {
    po: str(r.po),
    ro: str(r.ro),
    dateFrom: str(r.date_from),
    dateTo: str(r.date_to),
    note: str(r.invoice_note),
    headerNote: str(r.header_note),
    tax: num(r.tax),
    discount: num(r.discount),
    discountType: num(r.discount_type),
    discountDetail: str(r.discount_detail),
    subtotal: num(r.subtotal),
    total: num(r.total),
  }
}

/**
 * Las lecturas de Reactivate invoice (plans/plan-reactivar-invoice, §2.4): cómo está hoy la invoice, cómo estaba al eliminarla
 * y qué hay en otras invoices activas. SQL crudo de lectura sobre la **conexión principal**, porque cruza muchas tablas:
 * dentro de la transacción del POST lee por la misma conexión, después de los candados. Toda lectura lleva la empresa de la
 * sesión, también lo que se busca con los ids que guardó la foto.
 */
@Injectable()
export class InvoiceReactivationRulesRepository {
  constructor(@InjectDataSource() private readonly db: DataSource) {}

  /** La invoice, solo si es de la empresa. El total es el mismo de la lista (`deletedStatementMoneySql`). */
  async loadScoped(id: number, idProvider: number): Promise<ScopedStatement | null> {
    const rows: Row[] = await this.db.query(
      `SELECT s.id, s.full_nro, s.id_dealer, s.statement_type, s.estado, s.po, s.ro,
              ${day('s.fecha_desde')} AS date_from, ${day('s.fecha_hasta')} AS date_to,
              s.invoice_note, s.header_note, s.tax, s.discount, s.discount_type, s.discount_detail,
              GET_SUBTOTAL_BY_STATEMENT(s.id, NULL) AS subtotal,
              GET_TOTAL_BY_STATEMENT(s.id, s.discount, NULL, s.discount_type, NULL) AS total,
              IS_STATEMENT_PARTIAL_OR_FULL_BILLED(s.id) AS has_payment
         FROM INVOICE_STATEMENT s
        WHERE s.id = ? AND s.id_dealer_provider = ?`,
      [id, idProvider],
    )
    const r = rows[0]
    if (!r) return null
    const total = Number(r.total ?? 0)
    return {
      id: Number(r.id),
      fullNro: String(r.full_nro),
      idDealer: Number(r.id_dealer),
      statementType: Number(r.statement_type),
      active: Number(r.estado) === 1,
      header: { ...header(r), total },
      discountAmount: Math.round((Number(r.subtotal ?? 0) - total) * 100) / 100,
      hasPayment: Number(r.has_payment) === 1,
    }
  }

  /**
   * La eliminación vigente. La foto vale solo si es de la última: si después hay otro «Invoice deleted» o un «Invoice
   * reactivated», la eliminación de ahora no la guardó el sistema. Igual la fecha: si lo último es «reactivated», no se sabe.
   */
  async loadDeletion(id: number): Promise<Deletion> {
    const logs: Row[] = await this.db.query(
      `SELECT l.id, l.desc_cambio, ${at('l.fecha')} AS fecha
         FROM LOG_CHANGE l
        WHERE l.id_invoice_statement = ? AND l.desc_cambio IN (?, ?)
        ORDER BY l.id DESC LIMIT 1`,
      [id, LOG_INVOICE_DELETED, LOG_INVOICE_REACTIVATED],
    )
    const last = logs[0]
    if (!last || last.desc_cambio !== LOG_INVOICE_DELETED) return { idSnapshot: null, idLog: null, deletedAt: null }
    const snapshots: Row[] = await this.db.query(
      `SELECT d.id FROM INVOICE_STATEMENT_DELETED d WHERE d.id_statement = ? AND d.id_log_change = ?`,
      [id, Number(last.id)],
    )
    return { idSnapshot: num(snapshots[0]?.id), idLog: Number(last.id), deletedAt: str(last.fecha) }
  }

  /** Cómo estaba al eliminarla. */
  async loadSnapshot(idSnapshot: number): Promise<InvoiceState> {
    const heads: Row[] = await this.db.query(
      `SELECT d.po, d.ro, ${day('d.fecha_desde')} AS date_from, ${day('d.fecha_hasta')} AS date_to,
              d.invoice_note, d.header_note, d.tax, d.discount, d.discount_type, d.discount_detail, d.subtotal, d.total
         FROM INVOICE_STATEMENT_DELETED d WHERE d.id = ?`,
      [idSnapshot],
    )
    const lines: Row[] = await this.db.query(
      `SELECT l.*, ${at('l.punch_in')} AS punch_in_at, ${at('l.punch_out')} AS punch_out_at,
              ${at('l.break_start')} AS break_start_at, ${at('l.break_end')} AS break_end_at
         FROM INVOICE_STATEMENT_DELETED_LINE l WHERE l.id_statement_deleted = ? ORDER BY l.id`,
      [idSnapshot],
    )
    const workOrders = new Map<number, WoState>()
    const state: InvoiceState = { header: header(heads[0]), workOrders: [], invoiced: [], punches: [], freeLines: [] }
    for (const l of lines) {
      if (l.id_invoice != null) {
        const idInvoice = Number(l.id_invoice)
        const idService = Number(l.id_invoice_service)
        const wo = workOrders.get(idInvoice) ?? {
          idInvoice,
          wo: String(l.wo_nro ?? ''),
          active: Number(l.wo_estado) === 1,
          ro: str(l.wo_ro),
          po: str(l.wo_po),
          stock: str(l.wo_stock_number),
          vin: str(l.wo_vin),
          department: str(l.wo_department),
          services: [],
        }
        workOrders.set(idInvoice, wo)
        if (l.service_price != null) {
          wo.services.push({ idService, name: String(l.service_name ?? ''), price: Number(l.service_price), qty: num(l.service_qty) })
        }
        if (Number(l.is_invoiced) === 1) state.invoiced.push({ idInvoice, idService })
      } else if (l.id_employee_work != null) {
        state.punches.push({
          idEmployeeWork: Number(l.id_employee_work),
          employee: String(l.employee_name ?? ''),
          active: Number(l.punch_estado) === 1,
          punchIn: str(l.punch_in_at),
          punchOut: str(l.punch_out_at),
          breakStart: str(l.break_start_at),
          breakEnd: str(l.break_end_at),
          onlyTimecard: Number(l.only_timecard) === 1,
          saved: num(l.amount),
          amount: num(l.punch_amount),
        })
      } else {
        state.freeLines.push({ description: String(l.description ?? ''), qty: num(l.generic_qty), amount: num(l.amount) })
      }
    }
    state.workOrders = [...workOrders.values()]
    return state
  }

  /** Cómo está hoy, con las WO de la foto que legacy ya sacó de la invoice (`extraWorkOrders`). */
  async loadCurrent(statement: ScopedStatement, idProvider: number, extraWorkOrders: number[]): Promise<InvoiceState> {
    const lines: Row[] = await this.db.query(
      `SELECT r.id_invoice, r.id_invoice_service, r.id_employee_work, r.description, r.generic_qty, r.amount, r.only_timecard
         FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement = ? ORDER BY r.id`,
      [statement.id],
    )
    const invoiced = lines
      .filter((l) => l.id_invoice != null)
      .map((l) => ({ idInvoice: Number(l.id_invoice), idService: Number(l.id_invoice_service) }))
    const freeLines: FreeLineState[] = lines
      .filter((l) => l.id_invoice == null && l.id_employee_work == null)
      .map((l) => ({ description: String(l.description ?? ''), qty: num(l.generic_qty), amount: num(l.amount) }))
    const workOrders = await this.loadWorkOrders([...invoiced.map((l) => l.idInvoice), ...extraWorkOrders], idProvider)
    const punches = lines.some((l) => l.id_employee_work != null) ? await this.loadPunches(statement.id, idProvider) : []
    return { header: statement.header, workOrders, invoiced, punches, freeLines }
  }

  private async loadWorkOrders(ids: number[], idProvider: number): Promise<WoState[]> {
    const unique = [...new Set(ids)]
    if (!unique.length) return []
    const rows: Row[] = await this.db.query(
      `SELECT i.id, i.full_nro, i.estado, i.ro, i.po, i.stock_number, c.vin,
              COALESCE(NULLIF(d.nombre, ''), dp.nombre) AS department
         FROM INVOICE i
         LEFT JOIN CAR c ON c.id = i.id_car
         LEFT JOIN DEPARTMENT d ON d.id = i.id_department
         LEFT JOIN datos_parametricos dp ON dp.id_dato_parametrico = d.id_dato_parametrico
        WHERE i.id IN (${sqlMarks(unique)}) AND i.id_dealer_provider = ?
        ORDER BY i.id`,
      [...unique, idProvider],
    )
    const services: Row[] = await this.db.query(
      `SELECT isr.id_invoice, isr.id_service_invoice, sv.nombre, isr.price, isr.qty
         FROM INVOICE_SERVICE_REL isr
         JOIN INVOICE i ON i.id = isr.id_invoice AND i.id_dealer_provider = ?
         LEFT JOIN INVOICE_SERVICE sv ON sv.id = isr.id_service_invoice
        WHERE isr.id_invoice IN (${sqlMarks(unique)})
        ORDER BY isr.id`,
      [idProvider, ...unique],
    )
    const byWo = new Map<number, WoServiceState[]>()
    for (const s of services) {
      const list = byWo.get(Number(s.id_invoice)) ?? []
      list.push({ idService: Number(s.id_service_invoice), name: String(s.nombre ?? ''), price: Number(s.price), qty: num(s.qty) })
      byWo.set(Number(s.id_invoice), list)
    }
    return rows.map((r) => ({
      idInvoice: Number(r.id),
      wo: String(r.full_nro ?? ''),
      active: Number(r.estado) === 1,
      ro: str(r.ro),
      po: str(r.po),
      stock: str(r.stock_number),
      vin: str(r.vin),
      department: str(r.department),
      services: byWo.get(Number(r.id)) ?? [],
    }))
  }

  private async loadPunches(idStatement: number, idProvider: number): Promise<PunchState[]> {
    const rows: Row[] = await this.db.query(
      `SELECT tew.id, TRIM(u.nombre) AS employee, tew.estado, r.only_timecard, r.amount AS saved,
              ${TTK_PUNCH_AMOUNT_SQL} AS amount,
              ${at('tew.punch_in')} AS punch_in, ${at('tew.punch_out')} AS punch_out,
              ${at('tew.break_start')} AS break_start, ${at('tew.break_end')} AS break_end
         FROM INVOICE_STATEMENT_INV_REL r
         JOIN TTK_EMPLOYEE_WORK tew ON tew.id = r.id_employee_work AND tew.id_dealer_provider = ?
         LEFT JOIN usuarios u ON u.id_usuario = tew.id_author
        WHERE r.id_statement = ?
        ORDER BY tew.punch_in, tew.id`,
      [idProvider, idStatement],
    )
    return rows.map((r) => ({
      idEmployeeWork: Number(r.id),
      employee: String(r.employee ?? ''),
      active: Number(r.estado) === 1,
      punchIn: str(r.punch_in),
      punchOut: str(r.punch_out),
      breakStart: str(r.break_start),
      breakEnd: str(r.break_end),
      onlyTimecard: Number(r.only_timecard) === 1,
      saved: num(r.saved),
      amount: num(r.amount),
    }))
  }

  /**
   * Los servicios de esas WO que ya están en **otra** invoice activa de la empresa. Pide que el servicio esté en la WO: un
   * renglón con el servicio de otra WO (`invoice-automatica-unica-wo-renglones`) no cuenta.
   */
  async workOrdersOnActiveInvoices(ids: number[], idStatement: number, idProvider: number): Promise<WoOnActiveInvoice[]> {
    const unique = [...new Set(ids)]
    if (!unique.length) return []
    const rows: Row[] = await this.db.query(
      `SELECT DISTINCT i.id AS id_invoice, isr.id_service_invoice AS id_service, i.full_nro AS wo, sv.nombre AS service,
              s2.id AS id_statement, s2.statement_type, s2.full_nro AS invoice
         FROM INVOICE i
         JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
         JOIN INVOICE_STATEMENT_INV_REL r2 ON ${woServiceOnActiveInvoiceSql('r2', 'isr.id_invoice', 'isr.id_service_invoice')}
         JOIN INVOICE_STATEMENT s2 ON s2.id = r2.id_statement AND s2.id_dealer_provider = i.id_dealer_provider
         LEFT JOIN INVOICE_SERVICE sv ON sv.id = isr.id_service_invoice
        WHERE i.id IN (${sqlMarks(unique)}) AND i.estado = 1 AND i.id_dealer_provider = ? AND s2.id <> ?
        ORDER BY i.full_nro, sv.nombre, s2.full_nro`,
      [...unique, idProvider, idStatement],
    )
    return rows.map((r) => ({
      idInvoice: Number(r.id_invoice),
      idService: Number(r.id_service),
      idStatement: Number(r.id_statement),
      statementType: Number(r.statement_type),
      wo: String(r.wo ?? ''),
      service: String(r.service ?? ''),
      invoice: String(r.invoice),
    }))
  }

  /** De esas ponchadas, las que no están eliminadas y ya están en otra invoice activa de la empresa. */
  async punchesOnActiveInvoices(
    ids: number[],
    idStatement: number,
    idProvider: number,
  ): Promise<Array<{ idEmployeeWork: number; employee: string; punchDate: string; invoice: string }>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return []
    const rows: Row[] = await this.db.query(
      `SELECT DISTINCT tew.id, TRIM(u.nombre) AS employee, ${day('tew.punch_in')} AS punch_date, s2.full_nro AS invoice, tew.punch_in
         FROM TTK_EMPLOYEE_WORK tew
         JOIN INVOICE_STATEMENT_INV_REL r2 ON ${punchOnActiveInvoiceSql('r2', 'tew.id')}
         JOIN INVOICE_STATEMENT s2 ON s2.id = r2.id_statement AND s2.id_dealer_provider = tew.id_dealer_provider
         LEFT JOIN usuarios u ON u.id_usuario = tew.id_author
        WHERE tew.id IN (${sqlMarks(unique)}) AND tew.estado = 1 AND tew.id_dealer_provider = ? AND s2.id <> ?
        ORDER BY tew.punch_in, tew.id, s2.full_nro`,
      [...unique, idProvider, idStatement],
    )
    return rows.map((r) => ({
      idEmployeeWork: Number(r.id),
      employee: String(r.employee ?? ''),
      punchDate: String(r.punch_date ?? ''),
      invoice: String(r.invoice),
    }))
  }

  /** Otras Generic activas del dealer con las mismas fechas y el mismo total (D2). */
  async sameGenerics(statement: ScopedStatement, idProvider: number): Promise<Array<{ invoice: string; total: number }>> {
    const { dateFrom, dateTo, total } = statement.header
    const rows: Row[] = await this.db.query(
      `SELECT t.full_nro, t.total FROM (
         SELECT s.id, s.full_nro, GET_TOTAL_BY_STATEMENT(s.id, s.discount, NULL, s.discount_type, NULL) AS total
           FROM INVOICE_STATEMENT s
          WHERE s.id_dealer = ? AND s.id_dealer_provider = ? AND s.statement_type = ${STATEMENT_TYPE_GENERIC} AND s.estado = 1
            AND s.fecha_desde = ? AND s.fecha_hasta = ? AND s.id <> ?) t
        WHERE t.total = ? ORDER BY t.id`,
      [statement.idDealer, idProvider, dateFrom, dateTo, statement.id, total.toFixed(2)],
    )
    return rows.map((r) => ({ invoice: String(r.full_nro), total: Number(r.total) }))
  }

  // ------------------------------------------------------------------ sin foto: lo que el sistema sí guardó

  /**
   * Las WO con cambios registrados desde esa fecha, con el último. Sin las filas de piecework por empleado (permiso 12), ni las que
   * no editan la WO: un servicio leído («was readed») o una inspección aprobada.
   */
  async workOrdersEditedSince(ids: number[], since: string): Promise<Array<{ idInvoice: number; date: string; by: string }>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return []
    const rows: Row[] = await this.db.query(
      `SELECT l.id_invoice, ${at('l.fecha')} AS fecha, TRIM(u.nombre) AS autor
         FROM LOG_CHANGE l
         JOIN (SELECT id_invoice, MAX(id) AS id FROM LOG_CHANGE
                WHERE id_invoice IN (${sqlMarks(unique)}) AND id_invoice_statement IS NULL AND fecha > ?
                  AND (desc_json IS NULL OR IFNULL(JSON_VALUE(desc_json, '$.kind'), '') <> 'employee_piecework')
                  AND desc_cambio NOT LIKE '%was readed%' AND desc_cambio NOT LIKE '%inspected approved%'
                GROUP BY id_invoice) last ON last.id = l.id
         LEFT JOIN usuarios u ON u.id_usuario = l.id_autor
        ORDER BY l.id_invoice`,
      [...unique, since],
    )
    return rows.map((r) => ({ idInvoice: Number(r.id_invoice), date: String(r.fecha), by: String(r.autor ?? '') }))
  }

  /**
   * Las ponchadas corregidas desde esa fecha: el valor anterior de la primera corrección y el nuevo de la última. Los dos
   * salen del mismo registro (`datetime`): comparar uno con `TTK_EMPLOYEE_WORK` (`timestamp`) mezcla dos zonas horarias.
   */
  async punchCorrectionsSince(ids: number[], since: string): Promise<PunchCorrection[]> {
    const unique = [...new Set(ids)]
    if (!unique.length) return []
    return this.corrections(`l.id_ttk IN (${sqlMarks(unique)}) AND l.date_update > ?`, [...unique, since])
  }

  /** Las ponchadas de la invoice corregidas después de facturarlas: el importe guardado es el de las horas de antes. */
  async punchCorrectionsSinceInvoiced(idStatement: number): Promise<PunchCorrection[]> {
    return this.corrections(
      `EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL r
                WHERE r.id_statement = ? AND r.id_employee_work = l.id_ttk AND l.date_update > r.fecha_create)
       AND l.id_ttk IN (SELECT r2.id_employee_work FROM INVOICE_STATEMENT_INV_REL r2
                         WHERE r2.id_statement = ? AND r2.id_employee_work IS NOT NULL)`,
      [idStatement, idStatement],
    )
  }

  private async corrections(where: string, params: unknown[]): Promise<PunchCorrection[]> {
    const rows: Row[] = await this.db.query(
      `SELECT l.id_ttk,
              ${at('l.punch_in_old')} AS in_old, ${at('l.punch_out_old')} AS out_old,
              ${at('l.break_start_old')} AS bs_old, ${at('l.break_end_old')} AS be_old,
              ${at('l.punch_in')} AS in_new, ${at('l.punch_out')} AS out_new,
              ${at('l.break_start')} AS bs_new, ${at('l.break_end')} AS be_new
         FROM LOG_TTK_EMPLOYEE_WORK l
        WHERE ${where} AND l.punch_in IS NOT NULL AND l.punch_in_old IS NOT NULL
        ORDER BY l.id`,
      params,
    )
    const out = new Map<number, PunchCorrection>()
    for (const r of rows) {
      const id = Number(r.id_ttk)
      const now = { punchIn: str(r.in_new), punchOut: str(r.out_new), breakStart: str(r.bs_new), breakEnd: str(r.be_new) }
      const first = out.get(id)
      if (first) first.now = now
      else {
        const before = { punchIn: str(r.in_old), punchOut: str(r.out_old), breakStart: str(r.bs_old), breakEnd: str(r.be_old) }
        out.set(id, { idEmployeeWork: id, before, now })
      }
    }
    return [...out.values()]
  }

  /** La última corrección de cada ponchada desde esa fecha: cuándo y quién la hizo (`id_usuario`, no el empleado). */
  async punchesEditedSince(ids: number[], since: string): Promise<Array<{ idEmployeeWork: number; date: string; by: string }>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return []
    const rows: Row[] = await this.db.query(
      `SELECT l.id_ttk, ${at('l.date_update')} AS fecha, TRIM(u.nombre) AS autor
         FROM LOG_TTK_EMPLOYEE_WORK l
         JOIN (SELECT id_ttk, MAX(id) AS id FROM LOG_TTK_EMPLOYEE_WORK
                WHERE id_ttk IN (${sqlMarks(unique)}) AND date_update > ? GROUP BY id_ttk) last ON last.id = l.id
         LEFT JOIN usuarios u ON u.id_usuario = l.id_usuario`,
      [...unique, since],
    )
    return rows.map((r) => ({ idEmployeeWork: Number(r.id_ttk), date: String(r.fecha), by: String(r.autor ?? '') }))
  }

  /** El último registro de una Generic anterior a su eliminación. */
  async genericLogBefore(idStatement: number, idLogDeleted: number): Promise<GenericLogSnapshot | null> {
    const rows: Row[] = await this.db.query(
      `SELECT l.desc_json FROM LOG_CHANGE l
        WHERE l.id_invoice_statement = ? AND l.id < ? AND l.desc_json IS NOT NULL AND l.desc_cambio LIKE 'Generic invoice%'
        ORDER BY l.id DESC LIMIT 1`,
      [idStatement, idLogDeleted],
    )
    try {
      const json = JSON.parse(String(rows[0]?.desc_json ?? 'null')) as GenericLogSnapshot | null
      return json && Array.isArray(json.items) ? json : null
    } catch {
      return null
    }
  }

  /** Si después de eliminarla le tocaron el PO o el RO, o la guardó un editor de Generic abierto en otra pestaña. */
  async poRoEditedAfter(idStatement: number, idLogDeleted: number): Promise<{ po: boolean; ro: boolean }> {
    const rows: Row[] = await this.db.query(
      `SELECT IFNULL(SUM(l.desc_cambio LIKE 'Invoice PO#%' OR l.desc_cambio LIKE 'Generic invoice%'), 0) AS po,
              IFNULL(SUM(l.desc_cambio LIKE 'Invoice RO#%' OR l.desc_cambio LIKE 'Generic invoice%'), 0) AS ro
         FROM LOG_CHANGE l WHERE l.id_invoice_statement = ? AND l.id > ?`,
      [idStatement, idLogDeleted],
    )
    return { po: Number(rows[0]?.po) > 0, ro: Number(rows[0]?.ro) > 0 }
  }

  /** Los nombres de esos servicios (los que una WO ya no tiene no vienen con ella). */
  async serviceNames(ids: number[]): Promise<Map<number, string>> {
    const unique = [...new Set(ids)]
    if (!unique.length) return new Map()
    const rows: Row[] = await this.db.query(`SELECT sv.id, sv.nombre FROM INVOICE_SERVICE sv WHERE sv.id IN (${sqlMarks(unique)})`, unique)
    return new Map(rows.map((r) => [Number(r.id), String(r.nombre ?? '')]))
  }

  isIndividual(statementType: number): boolean {
    return statementType === STATEMENT_TYPE_INDIVIDUAL
  }

  isGeneric(statementType: number): boolean {
    return statementType === STATEMENT_TYPE_GENERIC
  }
}
