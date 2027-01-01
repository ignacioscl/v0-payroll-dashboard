import { Injectable, Logger } from '@nestjs/common'
import { InjectDataSource } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'

import { SRS_CONNECTION } from '../../srs.datasource'
import { WoAge, woAgeBetween } from '../work-orders-age'
import { WoFilesEnv, woFilesEnv } from '../work-orders-env'
import { WorkOrderRowService, parseServiceNames, toWorkOrderRow } from '../work-orders-list-row'
import { WO_STATUS_COMPLETED, workOrdersRowsQuery } from '../work-orders-list-sql'
import {
  WO_READ_LIMIT,
  WoContactType,
  woContactsQuery,
  woDetailServicesQuery,
  woLogQuery,
  woReminderCountQuery,
  woReminderNamesQuery,
  woReminderSourcesQuery,
  woRepetitionsExistQuery,
  woRepetitionsQuery,
  woServicesAddedCountQuery,
} from '../work-orders-read-sql'
import { ReadableWo, assertWoReadable } from '../work-orders-readable'
import { WoNow, woNow } from '../work-orders-time'
import { WoView, woViewFlagsFor } from '../work-orders-view-by-dealer'
import type { WoViewer } from '../work-orders-viewer'

/** `INVOICE_STATEMENT.statement_type` (`public/js/app.commons.js:1310-1312`): 1 Individual, 2 By Services, 3 Multi Services, 4 Selected services, 5 Time tracking. */
export interface WorkOrderDetailService {
  /** `INVOICE_SERVICE_REL.id`: clave del renglón. */
  id: number
  idService: number
  name: string
  /** **Precio unitario** (`INVOICE_SERVICE_REL.price`, sin multiplicar por la cantidad: §16 M5). `null` si el usuario no ve Price en el dealer de la WO. */
  price: number | null
  qty: number
  /** `INVOICE_STATEMENT.full_nro`; `null` sin invoice. */
  invoiceNumber: string | null
  invoiceType: number | null
  /** `INVOICE_STATEMENT.fecha_create`, texto de la base. */
  invoiceDate: string | null
  /** `true` Yes, `false` No, `null` sin invoice. */
  sent: boolean | null
  /** `BILLING.fecha` (`YYYY-MM-DD`) y `BILLING.check_number` del cobro activo. */
  checkDate: string | null
  checkNumber: string | null
}

export interface WorkOrderDetail {
  id: number
  fullNro: string
  deleted: boolean
  idDealer: number
  idCar: number
  vin: string
  /** Qué muestra el detalle de esta WO: sin mapa por dealer, RO, PO y Salesperson se ven siempre (`app.intway-permissions.js:232-234`). */
  view: { ro: boolean; po: boolean; salesperson: boolean; price: boolean }
  /** `null` si `view.ro` / `view.po` es falso, o si está vacío (la pantalla muestra «N/A»). */
  ro: string | null
  po: string | null
  authorName: string
  createdAt: string
  /** «Detailed by»: empleados, separados por coma; `null` si no hay (la columna no se dibuja). */
  employees: string | null
  /** El contacto (nombre y teléfono con máscara) o, si no hay, el texto libre de la WO. `null` si no hay o si no lo ve. */
  salesperson: { name: string; phone: string } | null
  statusId: number
  /** `WORKFLOW.descripcion`: el detalle no usa los nombres alternativos de la empresa. */
  statusName: string
  statusColor: string | null
  promiseAt: string | null
  /** Stock de la WO: el detalle lo muestra siempre, como legacy (`app.invoice_main_detail_inv.js:69`). */
  stockNumber: string | null
  photosCount: number
  attachmentsCount: number
  /** `INVOICE.damage`: el croquis de 14 × 8, tal como está guardado. */
  damage: string | null
  lat: number | null
  lng: number | null
  carLat: number | null
  carLng: number | null
  services: WorkOrderDetailService[]
}

export interface WorkOrderLogRow {
  id: number
  /** `LOG_CHANGE.desc_cambio`: **texto con HTML de legacy**; la pantalla lo muestra saneado. */
  change: string
  author: string
  /** `LOG_CHANGE.fecha`, texto de la base. */
  date: string
  /** Primera palabra de `LOG_CHANGE.origen` (`WEB`, `MOBILE`); vacío si no hay. */
  source: string
  /** Tiempo desde el movimiento anterior; `null` en el primero de la lista. */
  age: WoAge | null
}

export interface WorkOrderLog {
  rows: WorkOrderLogRow[]
  /** Hay más de 100 movimientos: `rows` trae los 100 más nuevos. */
  truncated: boolean
  /** «Total age»: Completed → del alta a la fecha de Done (`null` si no tiene fecha de Done); si no, del alta a ahora (Nueva York). */
  totalAge: WoAge | null
}

export interface WorkOrderFilesAccess {
  idCar: number
  env: WoFilesEnv
}

export interface WorkOrderContactsResponse {
  results: Array<{ id: number; label: string }>
  truncated: boolean
}

export interface WorkOrderReminder {
  idDealer: number
  dealerName: string
  idService: number
  name: string
  /** Hora configurada, `HH:mm`. */
  time: string
  /** WO de hoy con ese servicio en ese dealer; `null` si todavía no llegó la hora (Nueva York). El aviso va cuando es 0. */
  count: number | null
}

export interface WorkOrderRepetition {
  id: number
  fullNro: string
  createdAt: string
  vin: string
  carYear: number | null
  carMake: string
  carModel: string
  carColor: string | null
  services: WorkOrderRowService[]
}

export interface WorkOrderNotices {
  /** WO con servicios agregados sin leer; `null` si la empresa no usa ese aviso o si la lectura falló. */
  servicesAdded: number | null
  reminders: WorkOrderReminder[]
  repetitions: WorkOrderRepetition[]
}

const textOrNull = (v: unknown): string | null => (v == null || String(v) === '' ? null : String(v))
const numOrNull = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** `HH:mm` de una hora configurada (`9:5` no vale; `9:05` y `09:05` sí). `null` si no es una hora. */
export function reminderTime(value: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value ?? '').trim())
  if (!m) return null
  const hours = Number(m[1])
  const minutes = Number(m[2])
  if (hours > 23 || minutes > 59) return null
  return `${String(hours).padStart(2, '0')}:${m[2]}`
}

/**
 * `json_service_notification`: lista de `{ time, idService, name }` (`public/php/pojos/DealerRelAdditional.php:61-72`). Lo
 * que no se entiende, se saltea. **El `name` guardado no se usa** (en la base está en nulo): legacy arma el nombre con el
 * servicio (`DealerRelServiceHelper::castServiceNotification`), y acá lo resuelve `woReminderNamesQuery`.
 */
export function parseReminders(json: unknown): Array<{ time: string; idService: number }> {
  if (json == null || json === '') return []
  let list: unknown
  try {
    list = typeof json === 'string' ? JSON.parse(json) : json
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const out: Array<{ time: string; idService: number }> = []
  for (const item of list as Array<Record<string, unknown> | null>) {
    const time = reminderTime(item?.time)
    const idService = Number(item?.idService)
    if (time === null || !Number.isInteger(idService) || idService <= 0) continue
    out.push({ time, idService })
  }
  return out
}

/** «Total age» (D-H, §16 M4). */
export function woTotalAge(
  wo: { createdAt: string; statusId: number; statusDate: string | null; statusTime: string | null },
  now: WoNow,
): WoAge | null {
  if (wo.statusId === WO_STATUS_COMPLETED) {
    if (wo.statusDate === null) return null
    return woAgeBetween(wo.createdAt, `${wo.statusDate} ${wo.statusTime ?? '00:00:00'}`)
  }
  return woAgeBetween(wo.createdAt, now.now)
}

/**
 * El **núcleo** de las lecturas de Work Orders además de la lista (plans/plan-wo-v0-e1-lista, §7.1, §7.6 y D-L): recibe
 * quién mira (`WoViewer`) y qué ve (`WoView`); **no conoce el pedido HTTP ni la puerta de la pantalla**. Toda lectura de
 * una WO por su id empieza por `assertWoReadable`.
 */
@Injectable()
export class WorkOrdersReadCore {
  private readonly logger = new Logger(WorkOrdersReadCore.name)

  constructor(@InjectDataSource(SRS_CONNECTION) private readonly srs: DataSource) {}

  /** 403 `Forbidden` (sin decir si existe) si el usuario no ve esa WO; si la ve, su dealer y su auto. */
  assertWoReadable(viewer: WoViewer, idInvoice: number): Promise<ReadableWo> {
    return assertWoReadable(this.srs, viewer, idInvoice)
  }

  /** Cabecera del detalle y tabla SERVICES/INVOICES. */
  async detail(viewer: WoViewer, view: WoView, idInvoice: number, now: WoNow = woNow()): Promise<WorkOrderDetail> {
    const wo = await this.assertWoReadable(viewer, idInvoice)
    const rowsQuery = workOrdersRowsQuery([wo.id], viewer.idCompany)
    const raw: Array<Record<string, unknown>> = await this.srs.query(rowsQuery.sql, rowsQuery.params)
    // La WO acaba de pasar el alcance: si la consulta de datos no la trae (un JOIN de más), es un dato roto, no un permiso.
    if (raw.length === 0) throw new Error(`Work order ${wo.id} passed the scope check but has no row`)
    const row = toWorkOrderRow(raw[0], { now, companyHighlights: false })

    const flags = woViewFlagsFor(view, row.idDealer)
    // `isShownInWo`: sin mapa, RO, PO y Salesperson se muestran siempre; Price sigue a la casilla (`hasViewPrice`).
    const shown = (flag: boolean) => view.byDealer === null || flag
    const show = { ro: shown(flags.viewRo), po: shown(flags.viewPo), salesperson: shown(flags.viewSalesman), price: flags.viewPrice }

    const servicesQuery = woDetailServicesQuery(wo.id)
    const services: Array<Record<string, unknown>> = await this.srs.query(servicesQuery.sql, servicesQuery.params)

    const salesperson = row.salesperson
      ? { name: row.salesperson.name, phone: row.salesperson.phone }
      : row.salesman !== null
        ? { name: row.salesman, phone: '' }
        : null

    return {
      id: row.id,
      fullNro: row.fullNro,
      deleted: row.deleted,
      idDealer: row.idDealer,
      idCar: row.idCar,
      vin: row.vin,
      view: show,
      ro: show.ro ? textOrNull(row.ro) : null,
      po: show.po ? textOrNull(row.po) : null,
      authorName: row.authorName,
      createdAt: row.createdAt,
      employees: row.employees,
      salesperson: show.salesperson ? salesperson : null,
      statusId: row.statusId,
      statusName: row.statusName,
      statusColor: row.statusColor,
      promiseAt: row.promiseAt,
      stockNumber: textOrNull(row.stockNumber),
      photosCount: row.photosCount,
      attachmentsCount: row.attachmentsCount,
      damage: row.damage,
      lat: row.lat,
      lng: row.lng,
      carLat: row.carLat,
      carLng: row.carLng,
      services: services.map((s) => {
        const sended = s.sended == null || s.sended === '' ? null : Number(s.sended)
        return {
          id: Number(s.id),
          idService: Number(s.id_service),
          name: String(s.name ?? ''),
          price: show.price ? numOrNull(s.price) : null,
          qty: Number(s.qty ?? 1),
          invoiceNumber: textOrNull(s.statement_nro),
          invoiceType: numOrNull(s.statement_type),
          invoiceDate: textOrNull(s.statement_date),
          sent: sended === null ? null : sended === 1 ? true : sended === 0 ? false : null,
          checkDate: textOrNull(s.check_date),
          checkNumber: textOrNull(s.check_number),
        }
      }),
    }
  }

  /** Historial de cambios: los 100 movimientos más nuevos, de viejo a nuevo, con sus tiempos. */
  async log(viewer: WoViewer, idInvoice: number, opts: { viewPiecework: boolean }, now: WoNow = woNow()): Promise<WorkOrderLog> {
    const wo = await this.assertWoReadable(viewer, idInvoice)
    const head: Array<Record<string, unknown>> = await this.srs.query(
      `SELECT i.fecha_alta AS fecha_alta, i.id_workflow AS id_workflow, i.date_last_chg_workflow AS status_date, i.time_last_chg_workflow AS status_time
         FROM INVOICE i
        WHERE i.id = ? AND i.id_dealer_provider = ?`,
      [wo.id, viewer.idCompany],
    )
    const query = woLogQuery(wo.id, opts.viewPiecework)
    const found: Array<Record<string, unknown>> = await this.srs.query(query.sql, query.params)
    // Se pidió una fila de más: si llegó, es la más vieja y no va.
    const truncated = found.length > WO_READ_LIMIT
    const list = truncated ? found.slice(found.length - WO_READ_LIMIT) : found

    let previous: string | null = null
    const rows: WorkOrderLogRow[] = list.map((r) => {
      const date = String(r.fecha ?? '')
      const age = previous === null ? null : woAgeBetween(previous, date)
      previous = date
      return {
        id: Number(r.id),
        change: String(r.desc_cambio ?? ''),
        author: String(r.author ?? ''),
        date,
        source: String(r.origen ?? '').trim().split(' ')[0],
        age,
      }
    })
    const h = head[0]
    const totalAge = h
      ? woTotalAge(
          { createdAt: String(h.fecha_alta ?? ''), statusId: Number(h.id_workflow), statusDate: textOrNull(h.status_date), statusTime: textOrNull(h.status_time) },
          now,
        )
      : null
    return { rows, truncated, totalAge }
  }

  /** Para las rutas de Next de fotos y adjuntos (D-K): el auto de la WO y el ambiente, solo si la WO es del usuario. */
  async filesAccess(viewer: WoViewer, idInvoice: number): Promise<WorkOrderFilesAccess> {
    const wo = await this.assertWoReadable(viewer, idInvoice)
    return { idCar: wo.idCar, env: woFilesEnv() }
  }

  /** Combo de Salesperson / Service Advisor / Technician de los dealers elegidos. */
  async contacts(
    viewer: WoViewer,
    filter: { dealerIds: readonly number[]; type: WoContactType; search: string | null; limit: number },
  ): Promise<WorkOrderContactsResponse> {
    const query = woContactsQuery(viewer, filter)
    const rows: Array<{ id: unknown; name: unknown }> = await this.srs.query(query.sql, query.params)
    const truncated = rows.length > filter.limit
    return { results: rows.slice(0, filter.limit).map((r) => ({ id: Number(r.id), label: String(r.name ?? '') })), truncated }
  }

  /** Los tres avisos, cada uno por su cuenta: uno que falla queda vacío (y en el log) y no rompe los otros (§7.6). */
  async notices(viewer: WoViewer, dealerIds: readonly number[], opts: { companyHasNotify: boolean }, now: WoNow = woNow()): Promise<WorkOrderNotices> {
    const safe = async <T>(name: string, fallback: T, read: () => Promise<T>): Promise<T> => {
      try {
        return await read()
      } catch (error) {
        this.logger.error(`Work Orders notices: ${name} failed: ${error instanceof Error ? error.message : String(error)}`)
        return fallback
      }
    }
    const [servicesAdded, reminders, repetitions] = await Promise.all([
      safe<number | null>('services added', null, () => (opts.companyHasNotify ? this.servicesAdded(viewer, dealerIds) : Promise.resolve(null))),
      safe<WorkOrderReminder[]>('reminders', [], () => this.reminders(viewer, now)),
      safe<WorkOrderRepetition[]>('repetitions', [], () => this.repetitions(viewer, dealerIds, now)),
    ])
    return { servicesAdded, reminders, repetitions }
  }

  async servicesAdded(viewer: WoViewer, dealerIds: readonly number[]): Promise<number> {
    const query = woServicesAddedCountQuery(viewer, dealerIds)
    const rows: Array<{ cant: unknown }> = await this.srs.query(query.sql, query.params)
    return Number(rows[0]?.cant ?? 0)
  }

  /** Para los dealers de las filas de rol del usuario, como legacy (el Admin General no tiene filas: lista vacía). */
  async reminders(viewer: WoViewer, now: WoNow = woNow()): Promise<WorkOrderReminder[]> {
    const sources = woReminderSourcesQuery(viewer)
    const rows: Array<Record<string, unknown>> = await this.srs.query(sources.sql, sources.params)
    const nowTime = now.now.slice(11, 16)
    const seen = new Set<number>()
    const configured: Array<{ idDealer: number; dealerName: string; time: string; idService: number }> = []
    for (const r of rows) {
      const idDealer = Number(r.id_dealer)
      // Con varias relaciones vigentes vale la primera por fecha, tenga o no recordatorios (`$list[0]` de legacy).
      if (seen.has(idDealer)) continue
      seen.add(idDealer)
      for (const item of parseReminders(r.reminders)) configured.push({ idDealer, dealerName: String(r.dealer_name ?? ''), ...item })
    }
    if (configured.length === 0) return []

    // El nombre del cartel: «dealer - departamento - servicio», del servicio configurado (vacío si el servicio ya no está).
    const namesQuery = woReminderNamesQuery(viewer.idCompany, [...new Set(configured.map((c) => c.idService))])
    const named: Array<{ id: unknown; name: unknown }> = await this.srs.query(namesQuery.sql, namesQuery.params)
    const names = new Map(named.map((n) => [Number(n.id), String(n.name ?? '')]))

    const out: WorkOrderReminder[] = []
    for (const item of configured) {
      let count: number | null = null
      // Legacy: la hora configurada es **anterior** a la hora actual, al minuto.
      if (item.time < nowTime) {
        const query = woReminderCountQuery(viewer, item.idDealer, item.idService, now.today)
        const found: Array<{ n: unknown }> = await this.srs.query(query.sql, query.params)
        count = Number(found[0]?.n ?? 0)
      }
      out.push({ idDealer: item.idDealer, dealerName: item.dealerName, idService: item.idService, name: names.get(item.idService) ?? '', time: item.time, count })
    }
    return out
  }

  async repetitions(viewer: WoViewer, dealerIds: readonly number[], now: WoNow = woNow()): Promise<WorkOrderRepetition[]> {
    const exists = woRepetitionsExistQuery(viewer.idCompany, dealerIds)
    const has: Array<{ tiene: unknown }> = await this.srs.query(exists.sql, exists.params)
    if (Number(has[0]?.tiene ?? 0) !== 1) return []
    const query = woRepetitionsQuery(viewer, dealerIds, now.today)
    const rows: Array<Record<string, unknown>> = await this.srs.query(query.sql, query.params)
    return rows.map((r) => ({
      id: Number(r.id),
      fullNro: String(r.full_nro ?? ''),
      createdAt: String(r.fecha_alta ?? ''),
      vin: String(r.vin ?? ''),
      carYear: numOrNull(r.car_year),
      carMake: String(r.make_name ?? ''),
      carModel: String(r.model_name ?? ''),
      carColor: textOrNull(r.car_color),
      services: parseServiceNames(r.invoice_services_names),
    }))
  }
}
