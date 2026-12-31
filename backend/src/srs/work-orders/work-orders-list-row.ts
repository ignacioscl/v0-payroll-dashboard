/**
 * La fila de la lista de Work Orders (plans/plan-wo-v0-e1-lista, §7.2 «Filas calculadas en el servidor» y §8). El contrato
 * campo por campo está en `plans/plan-wo-v0-e1-lista/hechos/04-contrato-api.md`.
 *
 * - **Las fechas viajan como texto, tal como salen de la base** (`dateStrings` de la conexión): nunca pasan por `Date`.
 * - Lo que legacy arma en PHP o en el navegador llega hecho: teléfono con máscara (`Phone::getPhoneMask`), tiempo
 *   trabajado (`Invoice::getParseTime` + `parseDiffDate2Screen`), `hasSemiReq` (`Invoice::hasSemiReq`), los servicios
 *   (`GET_SERVICES_NAMES_BY_WO` partido) y lo de la promesa (`work-orders-promise.ts`).
 */
import { WORKFLOW_COMPLETED, WoPromiseLevel, WoRowHighlight, promiseIsToday, promiseLevel, promiseRowHighlight } from './work-orders-promise'
import type { WoNow } from './work-orders-time'

export interface WorkOrderRowContact {
  id: number
  name: string
  email: string
  /** `(xxx) xxx-xxxx`; vacío si no tiene. */
  phone: string
}

export interface WorkOrderRowService {
  /** Nombre como lo arma la base: `padre > hijo`, con ` (cantidad)` al final si la cantidad es mayor a 1. */
  name: string
  comment: string
  idService: number
  /** Quién lo agregó después de crear la WO; vacío si vino con la WO. */
  addedBy: string
  /** `INVOICE_SERVICE_REL.fecha_add_service`, texto de la base; `null` si no hay. */
  addedAt: string | null
  /** `false` = agregado y todavía sin leer («services added»). `null` si no fue agregado. */
  read: boolean | null
  qty: number
}

export interface WorkOrderRow {
  id: number
  /** `true` = WO eliminada (`INVOICE.estado = 0`). */
  deleted: boolean
  idCar: number
  vin: string
  carYear: number | null
  carColor: string | null
  carMake: string
  carModel: string
  carStockNumber: string | null
  carLat: number | null
  carLng: number | null
  isAuthorExternal: boolean
  authorName: string
  /** `INVOICE.fecha_alta`, `YYYY-MM-DD HH:mm:ss`. */
  createdAt: string
  /** `INVOICE.date_last_chg_workflow` (`YYYY-MM-DD`) y `time_last_chg_workflow` (`HH:mm:ss`). */
  statusDate: string | null
  statusTime: string | null
  /** El número que se muestra (`INVOICE.full_nro`). */
  fullNro: string
  woNro: number
  stockNumber: string | null
  ro: string | null
  po: string | null
  tag: string | null
  roSemiReq: boolean
  poSemiReq: boolean
  stockSemiReq: boolean
  /** Algún campo semi obligatorio está vacío. */
  hasSemiReq: boolean
  statusId: number
  statusName: string
  statusIcon: string | null
  statusColor: string | null
  /** Empleados asignados, separados por coma (tooltip de Status). */
  employees: string | null
  /** Nota del último cambio de estado (`INVOICE_AUX.NOTE`). */
  statusNote: string | null
  idDepartment: number
  departmentName: string
  idDealer: number
  dealerName: string
  services: WorkOrderRowService[]
  observation: string | null
  salesperson: WorkOrderRowContact | null
  /** Salesperson de texto libre (`INVOICE.salesman`): se muestra si no hay `salesperson`. */
  salesman: string | null
  technician: { id: number; name: string } | null
  advisor: WorkOrderRowContact | null
  /** Precio × cantidad de todos los servicios (`GET_TOTAL_BY_INVOICE`). `null` si el usuario no ve Price en el dealer de la WO. */
  total: number | null
  hasSpot: boolean
  /** Tiempo trabajado como lo muestra legacy: `1D 2H 5M`, `45 Minutes`; vacío si es cero. */
  workedTime: string
  workedMinutes: number
  /** `INVOICE.promise_datetime`, texto de la base. */
  promiseAt: string | null
  promiseLevel: WoPromiseLevel | null
  promiseIsToday: boolean
  rowHighlight: WoRowHighlight | null
  /** Qué dibuja la columna Approved, ya resuelto (ver `approvedDisplay`). */
  approvedDisplay: WoApprovedDisplay
  /** `null` = la WO no requiere aprobación. */
  approved: boolean | null
  approverName: string | null
  approvedAt: string | null
  unapprovedNote: string | null
  /** Inspección final: `null` no aplica, `-1` pendiente, `0` rechazada, `1` aprobada (el valor de `INVOICE.inspected`). */
  inspected: number | null
  inspectedByName: string | null
  inspectedAt: string | null
  /** Inspección interna: mismos valores (`INVOICE.internal_inspected`). */
  internalInspected: number | null
  internalInspectedByName: string | null
  internalInspectedAt: string | null
  /** Cantidad de fotos (`INVOICE.have_image`) y de adjuntos (`INVOICE.have_wo_image`). */
  photosCount: number
  attachmentsCount: number
  /** `INVOICE.damage`, el croquis de daños tal como está guardado. */
  damage: string | null
  lat: number | null
  lng: number | null
  hasSurvey: boolean
}

const text = (v: unknown): string => (v == null ? '' : String(v))
const textOrNull = (v: unknown): string | null => (v == null ? null : String(v))
const nonEmptyOrNull = (v: unknown): string | null => (v == null || String(v) === '' ? null : String(v))
const numOrNull = (v: unknown): number | null => {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}
const flag = (v: unknown): boolean => Number(v) === 1

/** `Phone::getPhoneMask` (`public/php/pojos/Phone.php:71-79`): `(xxx) xxx-xxxx` cortando el texto guardado. */
export function phoneMask(phone: unknown): string {
  const raw = text(phone)
  if (raw === '') return ''
  return `(${raw.slice(0, 3)}) ${raw.slice(3, 6)}-${raw.slice(6, 10)}`
}

/** Minutos de un `HH:MM` de la base (las horas pueden pasar de 24). Sin `:` es cero, como `Invoice::getParseTime`. */
export function workedMinutesOf(timeWorked: unknown): number {
  const raw = text(timeWorked)
  if (!raw.includes(':')) return 0
  const [hours, minutes] = raw.split(':')
  const total = Number(hours) * 60 + Number(minutes)
  return Number.isFinite(total) && total > 0 ? total : 0
}

/**
 * El tiempo trabajado como lo escribe legacy (`GeneralUtils::secondsToTime` + `parseDiffDate2Screen`,
 * `public/js/app.commons.js:1226-1244`): `1D 2H 5M`; solo minutos, `45 Minutes` / `1 Minute`; cero, vacío.
 */
export function workedTimeLabel(totalMinutes: number): string {
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  let out = days > 0 ? `${days}D` : ''
  if (hours > 0) out += `${out === '' ? '' : ' '}${hours}H`
  if (minutes > 0) out += out === '' ? `${minutes}${minutes > 1 ? ' Minutes' : ' Minute'}` : ` ${minutes}M`
  return out
}

/** `Invoice::hasSemiReq` (`public/php/pojos/Invoice.php:409-411`). */
export function hasSemiReqEmpty(r: { ro: unknown; po: unknown; stock: unknown; roSemiReq: unknown; poSemiReq: unknown; stockSemiReq: unknown }): boolean {
  const empty = (v: unknown) => v == null || String(v) === ''
  return (flag(r.roSemiReq) && empty(r.ro)) || (flag(r.poSemiReq) && empty(r.po)) || (flag(r.stockSemiReq) && empty(r.stock))
}

/**
 * Parte lo que devuelve `GET_SERVICES_NAMES_BY_WO`: servicios separados por coma, y de cada uno
 * `nombre|comentario|idServicio|quién lo agregó|fecha|leído|cantidad` (la base cambia por punto las comas del comentario).
 */
export function parseServiceNames(value: unknown): WorkOrderRowService[] {
  const raw = text(value)
  if (raw === '') return []
  return raw.split(',').map((item) => {
    const p = item.split('|')
    const qty = Number(p[6])
    return {
      name: p[0] ?? '',
      comment: p[1] ?? '',
      idService: Number(p[2]) || 0,
      addedBy: p[3] ?? '',
      addedAt: p[4] ? p[4] : null,
      read: p[5] === undefined || p[5] === '' ? null : Number(p[5]) !== 0,
      qty: Number.isFinite(qty) && p[6] !== undefined && p[6] !== '' ? qty : 1,
    }
  })
}

/** Qué dibuja la columna Approved. */
export type WoApprovedDisplay = 'none' | 'unapproved' | 'approved' | 'inspectionPending' | 'inspectionRejected' | 'inspectionApproved'

/**
 * La columna Approved (plan §16 M2 y §17 M1; copia de `public/modulos/invoices/js/app.invoice_global.js:208-277`).
 * Primero se decide si va **el auto**: la empresa usa inspección final o interna, la WO está Completed, alguna inspección
 * aplica a la WO y `approved` es nulo o 1. Color: interna pendiente → gris; interna rechazada → rojo; si no, el de la
 * final si aplica (pendiente gris, rechazada rojo, aprobada verde), o verde si solo aplica la interna y está aprobada.
 * Sin auto: `approved` nulo → vacío; 0 → X roja; 1 → tilde verde.
 */
export function approvedDisplay(r: {
  approved: boolean | null
  inspected: number | null
  internalInspected: number | null
  statusId: number
  companyHasInspection: boolean
}): WoApprovedDisplay {
  if (r.approved === false) return 'unapproved'
  const car = r.companyHasInspection && r.statusId === WORKFLOW_COMPLETED && (r.inspected !== null || r.internalInspected !== null)
  if (!car) return r.approved === null ? 'none' : 'approved'
  const byValue = (v: number | null): WoApprovedDisplay => (v === -1 ? 'inspectionPending' : v === 0 ? 'inspectionRejected' : 'inspectionApproved')
  if (r.inspected === null) return byValue(r.internalInspected)
  if (r.internalInspected === -1) return 'inspectionPending'
  if (r.internalInspected === 0) return 'inspectionRejected'
  return byValue(r.inspected)
}

export interface WorkOrderRowContext {
  now: WoNow
  /** La empresa de la sesión pinta la fila según la promesa (`woPromiseRowHighlightCompanies()`). */
  companyHighlights: boolean
}

/** Una fila de la consulta de datos (`WORK_ORDERS_SELECT`) → la fila que viaja. */
export function toWorkOrderRow(r: Record<string, unknown>, ctx: WorkOrderRowContext): WorkOrderRow {
  const statusId = Number(r.id_workflow)
  const promiseAt = textOrNull(r.promise_datetime)
  const minutes = workedMinutesOf(r.time_worked)
  const idPhone = Number(r.id_phone ?? 0)
  const idTechnician = Number(r.id_technician ?? 0)
  const idAdvisor = Number(r.id_advisor ?? 0)
  const approved = r.approved == null ? null : flag(r.approved)
  const inspected = numOrNull(r.inspected)
  const internalInspected = numOrNull(r.internal_inspected)
  return {
    id: Number(r.id),
    deleted: Number(r.estado) === 0,
    idCar: Number(r.id_car),
    vin: text(r.vin),
    carYear: numOrNull(r.car_year),
    carColor: nonEmptyOrNull(r.car_color),
    carMake: text(r.make_name),
    carModel: text(r.model_name),
    carStockNumber: textOrNull(r.car_stock_number),
    carLat: numOrNull(r.car_lat),
    carLng: numOrNull(r.car_lng),
    isAuthorExternal: flag(r.is_author_external),
    authorName: text(r.author_name),
    createdAt: text(r.fecha_alta),
    statusDate: textOrNull(r.date_last_chg_workflow),
    statusTime: textOrNull(r.time_last_chg_workflow),
    fullNro: text(r.full_nro),
    woNro: Number(r.wo_nro),
    stockNumber: textOrNull(r.inv_stock_number),
    ro: textOrNull(r.ro),
    po: textOrNull(r.po),
    tag: textOrNull(r.tag),
    roSemiReq: flag(r.ro_semi_req),
    poSemiReq: flag(r.po_semi_req),
    stockSemiReq: flag(r.stock_semi_req),
    hasSemiReq: hasSemiReqEmpty({
      ro: r.ro,
      po: r.po,
      stock: r.inv_stock_number,
      roSemiReq: r.ro_semi_req,
      poSemiReq: r.po_semi_req,
      stockSemiReq: r.stock_semi_req,
    }),
    statusId,
    statusName: text(r.workflow_name),
    statusIcon: textOrNull(r.workflow_icon),
    statusColor: textOrNull(r.workflow_color),
    employees: nonEmptyOrNull(r.employees_string),
    statusNote: nonEmptyOrNull(r.pause_note),
    idDepartment: Number(r.id_department),
    departmentName: text(r.department_name),
    idDealer: Number(r.dealer_id),
    dealerName: text(r.dealer_name),
    services: parseServiceNames(r.invoice_services_names),
    observation: nonEmptyOrNull(r.observation),
    salesperson: idPhone > 0 ? { id: idPhone, name: text(r.phone_name), email: text(r.phone_email), phone: phoneMask(r.phone_number) } : null,
    salesman: nonEmptyOrNull(r.salesman),
    technician: idTechnician > 0 ? { id: idTechnician, name: text(r.tech_name) } : null,
    advisor: idAdvisor > 0 ? { id: idAdvisor, name: text(r.advisor_name), email: text(r.advisor_email), phone: phoneMask(r.advisor_phone) } : null,
    total: Number(r.total ?? 0),
    hasSpot: flag(r.has_spot),
    workedTime: workedTimeLabel(minutes),
    workedMinutes: minutes,
    promiseAt,
    promiseLevel: promiseLevel(promiseAt, ctx.now),
    promiseIsToday: promiseIsToday(promiseAt, ctx.now),
    rowHighlight: promiseRowHighlight(promiseAt, ctx.now, { companyHighlights: ctx.companyHighlights, statusId }),
    approvedDisplay: approvedDisplay({
      approved,
      inspected,
      internalInspected,
      statusId,
      companyHasInspection: flag(r.has_final_inspect) || flag(r.has_internal_inspect),
    }),
    approved,
    approverName: nonEmptyOrNull(r.approver_name),
    approvedAt: textOrNull(r.approved_date),
    unapprovedNote: nonEmptyOrNull(r.unapprove_note),
    inspected,
    inspectedByName: nonEmptyOrNull(r.inspector_name),
    inspectedAt: textOrNull(r.inspected_date),
    internalInspected,
    internalInspectedByName: nonEmptyOrNull(r.internal_inspector_name),
    internalInspectedAt: textOrNull(r.internal_inspected_date),
    photosCount: Number(r.have_image ?? 0),
    attachmentsCount: Number(r.have_wo_image ?? 0),
    damage: nonEmptyOrNull(r.damage),
    lat: numOrNull(r.lat),
    lng: numOrNull(r.lng),
    hasSurvey: flag(r.has_survey),
  }
}
