import { isSrsBusy, SrsBusyError } from '@/lib/srs-busy-error'
import type { InvoiceDistrictOption } from '@/lib/srs-invoices-api'
import { requestNestJson } from '@/lib/srs-nest-client'
import { woFileNames, woFilesListUrl, type WoFileKind } from '@/lib/work-orders/wo-files'

/**
 * Los pedidos de Work Orders al Nest (`/srs/work-orders/…`), por el proxy común. Cada uno revisa allá «Work Orders >
 * Module Access» y la empresa de la sesión (plans/plan-wo-v0-e0-preparacion, D7). La empresa **no viaja**: es la de la
 * sesión. Contrato: `plans/plan-wo-v0-e1-lista/hechos/04-contrato-api.md`.
 */
const BASE = '/api/srs-kpis/work-orders'

export async function fetchWorkOrderDistricts(params: {
  search?: string
}): Promise<{ results: InvoiceDistrictOption[]; truncated: boolean }> {
  const q = params.search ? `?${new URLSearchParams({ search: params.search })}` : ''
  const res = await fetch(`${BASE}/lookups/districts${q}`, { cache: 'no-store' })
  if (isSrsBusy(res)) throw new SrsBusyError()
  if (!res.ok) throw new Error(`Work order districts (${res.status})`)
  const data = (await res.json()) as { results?: InvoiceDistrictOption[]; truncated?: boolean }
  return { results: data.results ?? [], truncated: Boolean(data.truncated) }
}

// ---------------------------------------------------------------------------------------------------------------
// La lista (plans/plan-wo-v0-e1-lista)
// ---------------------------------------------------------------------------------------------------------------

/** Estados de una WO (`INVOICE.id_workflow`). */
export const WO_STATUS_IN_TRANSIT = 15
export const WO_STATUS_ARRIVED = 5
export const WO_STATUS_IN_PROCESS = 6
export const WO_STATUS_COMPLETED = 7
export const WO_STATUS_PAUSE = 16
export const WO_LIST_STATUS_IDS = [
  WO_STATUS_IN_TRANSIT,
  WO_STATUS_ARRIVED,
  WO_STATUS_IN_PROCESS,
  WO_STATUS_COMPLETED,
  WO_STATUS_PAUSE,
] as const

/** «Rows»: las tandas que acepta el Nest (`WO_LIST_PAGE_SIZES`, pareja). */
export const WO_LIST_PAGE_SIZES = [25, 50, 100] as const
export type WoListPageSize = (typeof WO_LIST_PAGE_SIZES)[number]
export const WO_LIST_DEFAULT_PAGE_SIZE: WoListPageSize = 25

/**
 * El filtro con **los nombres exactos del DTO del Nest** (`WorkOrdersFilterDto`): el `ValidationPipe` descarta en
 * silencio un campo con otro nombre y la lista mostraría más de lo pedido. Lo arma `buildWorkOrdersRequest`
 * (`lib/work-orders/wo-filters-state.ts`) y lo controla el contrato `lib/work-orders/work-orders-filter-contract.json`.
 */
export interface WorkOrdersRequest {
  dealerIds: number[]
  dateFrom?: string
  dateTo?: string
  vin?: string
  stock?: string
  wo?: string
  statusIds?: number[]
  departmentIds?: number[]
  serviceIds?: number[]
  servicesOut?: boolean
  salespersonId?: number
  advisorId?: number
  technicianId?: number
  price?: number
  ro?: string
  po?: string
  tag?: string
  approved?: boolean
  inspected?: boolean
  ownWo?: boolean
  /** `true` con fotos (la cámara), `false` sin fotos. */
  photo?: boolean
  /** `true` con adjuntos (el clip), `false` sin adjuntos: el «WO without photo» de legacy. */
  attachments?: boolean
  deleted?: boolean
  dateByCompleted?: boolean
  withoutPo?: boolean
  withoutRo?: boolean
  withoutStock?: boolean
  /** Con encuesta contestada o ignorada: las que muestran el ícono. */
  survey?: boolean
  surveyResponse?: boolean
  surveyIgnored?: boolean
  surveyTextResponse?: boolean
  paid?: boolean
  /** Solo las WO con servicios agregados sin leer (el clic en el aviso «services added»). */
  onlyServicesAdded?: boolean
  vinOrder?: 'asc' | 'desc'
  idCar?: number
}

export interface WorkOrderContact {
  id: number
  name: string
  email?: string | null
  phone?: string | null
}

export interface WorkOrderService {
  /** `padre > hijo`, y ` (cantidad)` al final si la cantidad es mayor a 1. */
  name: string
  comment: string
  idService: number
  addedBy: string
  addedAt: string | null
  /** `false` = agregado y sin leer; `true` = leído; `null` = vino con la WO. */
  read: boolean | null
  qty: number
}

export type WoApprovedDisplay =
  | 'none'
  | 'unapproved'
  | 'approved'
  | 'inspectionPending'
  | 'inspectionRejected'
  | 'inspectionApproved'

/**
 * Una fila de la lista. **Fechas y horas: el texto de la base** (`YYYY-MM-DD HH:mm:ss`, `YYYY-MM-DD`, `HH:mm:ss`),
 * nunca un instante: se les da formato con `lib/format-db-datetime.ts`, sin pasar por `Date`.
 */
export interface WorkOrderRow {
  /** Id interno: clave de la fila y de los pedidos. No se muestra (se muestra `fullNro`). */
  id: number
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
  createdAt: string
  statusDate: string | null
  statusTime: string | null
  fullNro: string
  woNro: number
  stockNumber: string | null
  ro: string | null
  po: string | null
  tag: string | null
  roSemiReq: boolean
  poSemiReq: boolean
  stockSemiReq: boolean
  hasSemiReq: boolean
  statusId: number
  statusName: string
  statusIcon: string | null
  statusColor: string | null
  employees: string | null
  statusNote: string | null
  idDepartment: number
  departmentName: string
  /** Decide qué columnas e íconos ve el usuario en esa fila (mapa por dealer de `/config`). */
  idDealer: number
  dealerName: string
  services: WorkOrderService[]
  observation: string | null
  salesperson: WorkOrderContact | null
  salesman: string | null
  technician: { id: number; name: string } | null
  advisor: WorkOrderContact | null
  /** Precio × cantidad de todos los servicios; `null` si el usuario no ve Price en el dealer de esa WO. */
  total: number | null
  hasSpot: boolean
  workedTime: string
  workedMinutes: number
  promiseAt: string | null
  promiseLevel: 'black' | 'yellow' | 'red' | null
  promiseIsToday: boolean
  rowHighlight: 'yellow' | 'orange' | null
  approvedDisplay: WoApprovedDisplay
  approved: boolean | null
  approverName: string | null
  approvedAt: string | null
  unapprovedNote: string | null
  inspected: number | null
  inspectedByName: string | null
  inspectedAt: string | null
  internalInspected: number | null
  internalInspectedByName: string | null
  internalInspectedAt: string | null
  photosCount: number
  attachmentsCount: number
  damage: string | null
  lat: number | null
  lng: number | null
  hasSurvey: boolean
}

export interface WorkOrdersListResponse {
  rows: WorkOrderRow[]
  hasMore: boolean
}

export interface WorkOrdersSummary {
  /** Cantidad de WO de todo el filtro. */
  count: number
  /** Total de todo el filtro; `null` si el usuario no ve el total en ningún dealer elegido (no se dibuja la tarjeta). */
  total: number | null
}

/** Las casillas de un dealer (o las del rol, sin mapa): qué columnas e íconos ve el usuario. */
export interface WoViewFlags {
  viewPo: boolean
  viewRo: boolean
  viewSalesman: boolean
  viewPrice: boolean
  viewTotal: boolean
  viewAge: boolean
  viewTag: boolean
  viewStock: boolean
  hasQtyOwnColumn: boolean
  viewFiltersTvScreen: boolean
  viewIconsColumn: boolean
  hasStatusIcon: boolean
  hasPrintIcon: boolean
  hasPromiseDateIcon: boolean
  hasObsIcon: boolean
  hasViewEditIcon: boolean
  hasTrashIcon: boolean
  hasDamageIcon: boolean
  hasMapIcon: boolean
  hasSurveyIcon: boolean
}

export interface WorkOrdersConfig {
  refreshSeconds: number
  company: {
    hasFinalInspect: boolean
    hasInternalInspect: boolean
    hasNotify: boolean
    altStatusNames: boolean
    promiseRowHighlight: boolean
  }
  permissions: {
    districtFilter: boolean
    surveyFilters: boolean
  }
  view: {
    hasMap: boolean
    /** Sin mapa por dealer: las casillas que valen para todos los dealers. */
    fallback: WoViewFlags
    /**
     * Con mapa: las casillas de **todos** los dealers del usuario (no solo los elegidos); un dealer ausente = todo en
     * falso, nunca `fallback`. Sin mapa: `null`.
     */
    byDealer: Record<string, WoViewFlags> | null
  }
}

// ---------------------------------------------------------------------------------------------------------------
// El detalle de una WO, su historial y los avisos (contrato §6, §7 y §10)
// ---------------------------------------------------------------------------------------------------------------

/** Un renglón de la tabla SERVICES/INVOICES del detalle. Un servicio con más de un cobro activo puede venir repetido. */
export interface WorkOrderDetailService {
  id: number
  idService: number
  name: string
  /** Service Price: precio **unitario**, sin multiplicar por `qty`. `null` si `view.price` es falso. */
  price: number | null
  qty: number
  invoiceNumber: string | null
  /** 1 Individual, 2 By Services, 3 Multi Services, 4 Selected services, 5 Time tracking. */
  invoiceType: number | null
  invoiceDate: string | null
  sent: boolean | null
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
  /** Qué muestra el detalle de esta WO: con `false` la celda no va; con `true` y el dato en `null`, vacía. */
  view: { ro: boolean; po: boolean; salesperson: boolean; price: boolean }
  ro: string | null
  po: string | null
  authorName: string
  createdAt: string
  /** «Detailed by»; `null` = no se dibuja. */
  employees: string | null
  salesperson: { name: string; phone: string } | null
  statusId: number
  statusName: string
  statusColor: string | null
  promiseAt: string | null
  stockNumber: string | null
  photosCount: number
  attachmentsCount: number
  damage: string | null
  lat: number | null
  lng: number | null
  carLat: number | null
  carLng: number | null
  services: WorkOrderDetailService[]
}

/** Un tiempo como lo arma el servidor: los cinco números y el texto de legacy (`1Y 2M 3D 4H 5M`, `5 Minutes`, `Now`). */
export interface WorkOrderAge {
  years: number
  months: number
  days: number
  hours: number
  minutes: number
  label: string
}

export interface WorkOrderLogRow {
  id: number
  /** Texto con HTML de legacy: se muestra saneado (`woLogChangeText`), nunca como HTML. */
  change: string
  author: string
  date: string
  source: string
  /** Tiempo desde el movimiento anterior; `null` en el primero de la lista. */
  age: WorkOrderAge | null
}

export interface WorkOrderLog {
  /** Los 100 movimientos más nuevos, de viejo a nuevo. */
  rows: WorkOrderLogRow[]
  truncated: boolean
  /** `null`: WO Completed sin fecha de Done (se muestra «—»). */
  totalAge: WorkOrderAge | null
}

export interface WorkOrderReminder {
  idDealer: number
  dealerName: string
  idService: number
  /** `dealer - departamento - servicio`, ya armado; vacío si el servicio configurado ya no existe. */
  name: string
  time: string
  /** WO de hoy con ese servicio. `null` = todavía no llegó la hora. **El cartel va cuando es 0.** */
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
  services: WorkOrderService[]
}

export interface WorkOrdersNotices {
  /** WO con servicios agregados sin leer; `null` si la empresa no usa ese aviso o la lectura falló. */
  servicesAdded: number | null
  reminders: WorkOrderReminder[]
  repetitions: WorkOrderRepetition[]
}

/** Cabecera y tabla SERVICES/INVOICES de una WO. */
export function fetchWorkOrderDetail(idInvoice: number): Promise<WorkOrderDetail> {
  return requestNestJson(`${BASE}/${idInvoice}/detail`, { method: 'GET' }, 'Failed to load the work order')
}

/** Historial de cambios de una WO. */
export function fetchWorkOrderLog(idInvoice: number): Promise<WorkOrderLog> {
  return requestNestJson(`${BASE}/${idInvoice}/log`, { method: 'GET' }, 'Failed to load the log')
}

/** Los tres avisos de la lista para los dealers elegidos. */
export function fetchWorkOrdersNotices(dealerIds: number[]): Promise<WorkOrdersNotices> {
  const qs = new URLSearchParams({ dealerIds: dealerIds.join(',') })
  return requestNestJson(`${BASE}/notices?${qs}`, { method: 'GET' }, 'Failed to load the notices')
}

/**
 * El registro de acceso a la pantalla (una fila por usuario, IP y aplicación PRO): se manda **una vez al abrir, sin
 * esperar ni mirar el resultado**. La IP la agrega la ruta de Next al Nest; el navegador no manda nada.
 */
export function postWorkOrdersAccessLog(): void {
  void fetch(`${BASE}/access-log`, { method: 'POST', cache: 'no-store', keepalive: true }).catch(() => undefined)
}

/** Los nombres de las fotos o de los adjuntos de una WO (rutas de Next `app/api/work-order-files`). */
export async function fetchWorkOrderFiles(idInvoice: number, kind: WoFileKind): Promise<string[]> {
  const res = await fetch(woFilesListUrl(idInvoice, kind), { cache: 'no-store' })
  if (!res.ok) throw new Error(`Work order files (${res.status})`)
  const data = (await res.json()) as { files?: unknown }
  return woFileNames(data.files)
}

const post = <T>(path: string, body: unknown, fallback: string): Promise<T> =>
  requestNestJson<T>(`${BASE}${path}`, { method: 'POST', body: JSON.stringify(body) }, fallback)

/** Una tanda de la lista: `limit` filas desde `offset`. La tanda siguiente empieza en `offset + limit`. */
export function fetchWorkOrdersList(
  request: WorkOrdersRequest,
  offset: number,
  limit: number,
): Promise<WorkOrdersListResponse> {
  return post('/list', { ...request, offset, limit }, 'Failed to load the work orders')
}

/** Cantidad y total de **todo** el filtro (no de la tanda cargada). */
export function fetchWorkOrdersSummary(request: WorkOrdersRequest): Promise<WorkOrdersSummary> {
  return post('/summary', request, 'Failed to load the total')
}

/** Lo que la pantalla necesita para dibujarse con los dealers elegidos: banderas de la empresa y casillas por dealer. */
export function fetchWorkOrdersConfig(dealerIds: number[]): Promise<WorkOrdersConfig> {
  const qs = new URLSearchParams({ dealerIds: dealerIds.join(',') })
  return requestNestJson(`${BASE}/config?${qs}`, { method: 'GET' }, 'Failed to load the settings of the screen')
}

export interface WorkOrderLookupOption {
  id: number
  label: string
  sublabel?: string
  inactive?: boolean
}

export interface WorkOrderLookupResult {
  results: WorkOrderLookupOption[]
  truncated: boolean
}

/** Tope de los combos del Nest (`LOOKUP_MAX_ROWS`, pareja): para preguntar «qué sigue existiendo» de una sola vez. */
export const WO_LOOKUP_MAX_ROWS = 5000

async function getLookup(path: string, qs: URLSearchParams, what: string): Promise<WorkOrderLookupResult> {
  const res = await fetch(`${BASE}/lookups/${path}?${qs}`, { cache: 'no-store' })
  if (isSrsBusy(res)) throw new SrsBusyError()
  if (!res.ok) throw new Error(`${what} (${res.status})`)
  const data = (await res.json()) as { results?: WorkOrderLookupOption[]; truncated?: boolean }
  return { results: data.results ?? [], truncated: Boolean(data.truncated) }
}

/** Departamentos de los dealers elegidos. `showDeleted`: también los dados de baja, marcados `inactive`. */
export function fetchWorkOrderDepartments(params: {
  dealerIds: number[]
  search?: string
  showDeleted?: boolean
  limit?: number
}): Promise<WorkOrderLookupResult> {
  const qs = new URLSearchParams({ idDealer: params.dealerIds.join(',') })
  if (params.search) qs.set('search', params.search)
  if (params.showDeleted) qs.set('showDeleted', '1')
  if (params.limit) qs.set('limit', String(params.limit))
  return getLookup('departments', qs, 'Work order departments')
}

/** Servicios de los dealers elegidos; con departamentos, solo los de esos departamentos. */
export function fetchWorkOrderServices(params: {
  dealerIds: number[]
  departmentIds?: number[]
  search?: string
  showDeleted?: boolean
  limit?: number
}): Promise<WorkOrderLookupResult> {
  const qs = new URLSearchParams({ idDealer: params.dealerIds.join(',') })
  if (params.departmentIds?.length) qs.set('idDepartment', params.departmentIds.join(','))
  if (params.search) qs.set('search', params.search)
  if (params.showDeleted) qs.set('showDeleted', '1')
  if (params.limit) qs.set('limit', String(params.limit))
  return getLookup('services', qs, 'Work order services')
}

export type WorkOrderContactType = 'salesperson' | 'advisor' | 'technician'

/** Salesperson, Service Advisor o Technician de los dealers elegidos (filtro SP/SA/Tech). */
export function fetchWorkOrderContacts(params: {
  dealerIds: number[]
  type: WorkOrderContactType
  search?: string
}): Promise<WorkOrderLookupResult> {
  const qs = new URLSearchParams({ dealerIds: params.dealerIds.join(','), type: params.type })
  if (params.search) qs.set('search', params.search)
  return getLookup('contacts', qs, 'Work order contacts')
}
