import type { WorkOrdersRequest } from '@/lib/srs-work-orders-api'
import type { WoFilterVisibility } from '@/lib/work-orders/wo-view'

/**
 * El estado de los filtros de la lista de Work Orders y sus reglas (plans/plan-wo-v0-e1-lista, §7.7, §15 y §16), en
 * funciones puras con su test (`wo-filters-state.test.ts`). Los números L-xxx son los del inventario de legacy
 * (`plans/plan-migracion-wo-v0/inventario/01-lista-wo.md`).
 *
 * Qué WO salen lo decide el servidor: acá se arma el pedido y se aplican las reglas **del panel** (qué limpia Reset, qué
 * se limpia junto con qué, qué se guarda al filtrar por un auto).
 */

export const WO_TEXT_KEYS = ['vin', 'stock', 'wo', 'price', 'ro', 'po', 'tag'] as const
export const WO_CONTACT_KEYS = ['salesperson', 'advisor', 'technician'] as const
/**
 * Las casillas del panel. **La casilla «Unapproved WO» de legacy no va** (el DTO del Nest acepta `unapproved`, pero la
 * pantalla no lo manda): filtra lo mismo que Approved = Unapproved, que ya está en el filtro Approved de una sola opción.
 * «Solo las WO con servicios agregados» tampoco es del panel: es el clic en su aviso (`withServicesAdded`).
 */
export const WO_FLAG_KEYS = [
  'ownWo',
  'deleted',
  'byCompleted',
  'withoutPo',
  'withoutRo',
  'withoutStock',
  'survey',
  'surveyResponse',
  'surveyIgnored',
  'surveyText',
  'servicesOut',
] as const

export type WoTextKey = (typeof WO_TEXT_KEYS)[number]
export type WoContactKey = (typeof WO_CONTACT_KEYS)[number]
export type WoFlagKey = (typeof WO_FLAG_KEYS)[number]
/** Approved es de una sola opción (L-031). */
export type WoApprovedFilter = '' | 'approvedYes' | 'approvedNo' | 'inspectedYes' | 'inspectedNo'
export type WoPaidFilter = 'all' | 'paidYes' | 'paidNo'
/**
 * Fotos (la cámara de la fila) y adjuntos (el clip). **El «WO without photo» de legacy (L-035) es `attachments:
 * 'without'`**: con ese nombre filtraba las WO sin adjuntos, no las que no tienen fotos.
 */
export type WoHasFilter = 'all' | 'with' | 'without'
export const WO_HAS_KEYS = ['photo', 'attachments'] as const
export type WoHasKey = (typeof WO_HAS_KEYS)[number]
export type WoVinOrder = 'asc' | 'desc' | null

/** El largo de cada texto: el ancho de su columna en la base (pareja de `work-orders-list.dto.ts` del Nest). */
export const WO_TEXT_MAX: Record<WoTextKey, number> = { vin: 32, stock: 32, wo: 64, price: 9, ro: 16, po: 16, tag: 16 }
/** Price: hasta 999999.99 (lo que acepta el Nest). */
export const WO_PRICE_TYPING_RE = /^\d{0,6}(\.\d{0,2})?$/
const WO_PRICE_RE = /^\d{1,6}(\.\d{1,2})?$/

export interface WoContactChoice {
  id: number
  label: string
}

export interface WoFiltersState {
  text: Record<WoTextKey, string>
  contact: Record<WoContactKey, WoContactChoice | null>
  flags: Record<WoFlagKey, boolean>
  status: number[]
  departments: number[]
  services: number[]
  approved: WoApprovedFilter
  paid: WoPaidFilter
  has: Record<WoHasKey, WoHasFilter>
  /** Orden por VIN (L-016): el único orden que el usuario puede cambiar. */
  vinOrder: WoVinOrder
}

export const EMPTY_WO_FILTERS: WoFiltersState = {
  text: { vin: '', stock: '', wo: '', price: '', ro: '', po: '', tag: '' },
  contact: { salesperson: null, advisor: null, technician: null },
  flags: {
    ownWo: false,
    deleted: false,
    byCompleted: false,
    withoutPo: false,
    withoutRo: false,
    withoutStock: false,
    survey: false,
    surveyResponse: false,
    surveyIgnored: false,
    surveyText: false,
    servicesOut: false,
  },
  status: [],
  departments: [],
  services: [],
  approved: '',
  paid: 'all',
  has: { photo: 'all', attachments: 'all' },
  vinOrder: null,
}

/**
 * Un texto listo para aplicar: sin espacios en las puntas y con el largo de su columna. Price, además, como número
 * escrito entero (`12.` → `12`, `.5` → `0.5`): así el chip muestra lo mismo que viaja.
 */
export function normalizeWoText(key: WoTextKey, value: string): string {
  const text = value.trim().slice(0, WO_TEXT_MAX[key])
  if (key !== 'price') return text
  const price = text.replace(/\.$/, '')
  return price.startsWith('.') ? `0${price}` : price
}

/** Aplica varios textos a la vez (Enter aplica todo lo escrito). */
export function setWoTexts(f: WoFiltersState, values: Partial<Record<WoTextKey, string>>): WoFiltersState {
  const text = { ...f.text }
  for (const key of WO_TEXT_KEYS) {
    const value = values[key]
    if (value !== undefined) text[key] = normalizeWoText(key, value)
  }
  return { ...f, text }
}

export function setWoHas(f: WoFiltersState, key: WoHasKey, value: WoHasFilter): WoFiltersState {
  return { ...f, has: { ...f.has, [key]: value } }
}

export function setWoFlag(f: WoFiltersState, key: WoFlagKey, value: boolean): WoFiltersState {
  return { ...f, flags: { ...f.flags, [key]: value } }
}

/**
 * SP/SA/Tech (L-028): Salesperson va solo; Service Advisor y Technician se pueden combinar. Elegir Salesperson limpia
 * los otros dos, y elegir Service Advisor o Technician limpia Salesperson. Quitar uno no toca a los demás.
 */
export function setWoContact(f: WoFiltersState, key: WoContactKey, choice: WoContactChoice | null): WoFiltersState {
  if (!choice) return { ...f, contact: { ...f.contact, [key]: null } }
  if (key === 'salesperson') return { ...f, contact: { salesperson: choice, advisor: null, technician: null } }
  return { ...f, contact: { ...f.contact, salesperson: null, [key]: choice } }
}

/**
 * Reset (L-043): limpia VIN, Stock, WO, estado, Approved, departamentos y con ellos los servicios, Price, RO, PO, Own WO,
 * fotos y adjuntos, sin PO / RO / Stock, encuestas y SP/SA/Tech. **No limpia** TAG, Deleted WO, Filter Date by Completed,
 * Paid, «Filtering Out» ni el orden por VIN (los dealers son de la barra y tampoco se tocan).
 */
export function resetWoFilters(f: WoFiltersState): WoFiltersState {
  return {
    ...EMPTY_WO_FILTERS,
    text: { ...EMPTY_WO_FILTERS.text, tag: f.text.tag },
    flags: {
      ...EMPTY_WO_FILTERS.flags,
      deleted: f.flags.deleted,
      byCompleted: f.flags.byCompleted,
      servicesOut: f.flags.servicesOut,
    },
    paid: f.paid,
    vinOrder: f.vinOrder,
  }
}

const keep = (ids: readonly number[], valid: readonly number[]): number[] => {
  const set = new Set(valid)
  return ids.filter((id) => set.has(id))
}

/** ¿El cambio saca algún departamento del filtro? (Solo entonces hay que revisar los servicios: L-027.) */
export function removesDepartments(f: WoFiltersState, next: readonly number[]): boolean {
  const set = new Set(next)
  return f.departments.some((id) => !set.has(id))
}

/**
 * ¿Hace falta preguntar qué servicios son de los departamentos que quedan? Solo si el cambio saca un departamento, quedan
 * otros y hay servicios elegidos. Si no queda ninguno, los servicios se vacían sin preguntar (L-027).
 */
export function departmentsChangeNeedsServices(f: WoFiltersState, next: readonly number[]): boolean {
  return removesDepartments(f, next) && next.length > 0 && f.services.length > 0
}

/**
 * Cambiar los departamentos del filtro (L-027): al sacar un departamento se sacan sus servicios, es decir, quedan solo
 * los servicios de los departamentos que siguen en el filtro (`servicesOfNext`); **si no queda ningún departamento, se
 * vacían todos los servicios**. Agregar un departamento no toca los servicios.
 */
export function changeWoDepartments(
  f: WoFiltersState,
  next: readonly number[],
  servicesOfNext: readonly number[] | null,
): WoFiltersState {
  if (!removesDepartments(f, next)) return { ...f, departments: [...next] }
  if (next.length === 0) return { ...f, departments: [], services: [] }
  // Sin la lista (no se pudo pedir): se vacían, que es lo seguro; nunca queda un servicio de un departamento que se sacó.
  return { ...f, departments: [...next], services: servicesOfNext ? keep(f.services, servicesOfNext) : [] }
}

/**
 * Al sacar un dealer de la barra (L-013) se sacan del filtro sus departamentos y sus servicios: quedan los que siguen
 * existiendo para los dealers elegidos. Si había departamentos y no queda ninguno, los servicios se vacían (L-027).
 */
export function keepWoAvailable(
  f: WoFiltersState,
  available: { departments: readonly number[]; services: readonly number[] },
): WoFiltersState {
  const departments = keep(f.departments, available.departments)
  const lostAllDepartments = f.departments.length > 0 && departments.length === 0
  const services = lostAllDepartments ? [] : keep(f.services, available.services)
  // Si no se sacó nada, el mismo objeto: nada se vuelve a pedir ni a dibujar.
  if (departments.length === f.departments.length && services.length === f.services.length) return f
  return { ...f, departments, services }
}

/**
 * L-019 y §16 M1 (**informativo: lo aplica el servidor**): con VIN o WO # escritos no cuentan el rango de fechas, ni «sin
 * PO / RO / Stock», ni las encuestas. Stock # no los apaga. Con «Filter Date by Completed» el rango sí cuenta (es el de
 * la fecha de terminación). La pantalla lo usa solo para no mostrar como activo un rango que no filtra.
 */
export function woSearchSuspends(f: WoFiltersState): { dates: boolean; without: boolean; surveys: boolean } {
  const searching = f.text.vin.trim() !== '' || f.text.wo.trim() !== ''
  return { dates: searching && !f.flags.byCompleted, without: searching, surveys: searching }
}

// ---------------------------------------------------------------------------------------------------------------
// Clic en el VIN de una fila (plans/plan-wo-v0-e1-lista §15 y §16 M1)
// ---------------------------------------------------------------------------------------------------------------

/** El rango de la barra, `YYYY-MM-DD`; vacío = sin rango («lo abierto y lo de hoy»). */
export interface WoRange {
  from: string
  to: string
}
export const NO_WO_RANGE: WoRange = { from: '', to: '' }

/** La lista filtrada por un auto: qué auto, y lo que había antes para volver con la X. */
export interface WoCarFilter {
  idCar: number
  vin: string
  saved: { filters: WoFiltersState; range: WoRange }
}

export interface WoScreenFilters {
  filters: WoFiltersState
  car: WoCarFilter | null
}

export const EMPTY_WO_SCREEN_FILTERS: WoScreenFilters = { filters: EMPTY_WO_FILTERS, car: null }

/**
 * Clic en el VIN de una fila: guarda el estado entero (panel y rango) y deja **solo** el auto. Se suspenden todos los
 * demás filtros, también «Filter Date by Completed», Deleted y el rango. Con un auto ya puesto, otro clic no pisa lo
 * guardado (la X tiene que volver a la lista de antes del primer clic).
 */
export function applyWoCarFilter(
  screen: WoScreenFilters,
  car: { idCar: number; vin: string },
  range: WoRange,
): WoScreenFilters {
  if (screen.car) return screen
  return { filters: EMPTY_WO_FILTERS, car: { idCar: car.idCar, vin: car.vin, saved: { filters: screen.filters, range } } }
}

/** La X del chip del VIN: vuelve todo lo guardado, panel y rango. */
export function clearWoCarFilter(screen: WoScreenFilters): { screen: WoScreenFilters; range: WoRange | null } {
  if (!screen.car) return { screen, range: null }
  return { screen: { filters: screen.car.saved.filters, car: null }, range: screen.car.saved.range }
}

/**
 * Reset de la pantalla (L-043 y §15): además de lo del panel, vacía el rango de la barra (vuelve a «lo abierto y lo de
 * hoy») y quita el chip del VIN. Lo que Reset no limpia se conserva de lo que había antes del clic en el VIN.
 */
export function resetWoScreenFilters(screen: WoScreenFilters): { screen: WoScreenFilters; range: WoRange } {
  const base = screen.car ? screen.car.saved.filters : screen.filters
  return { screen: { filters: resetWoFilters(base), car: null }, range: NO_WO_RANGE }
}

/** Una regla del panel (L-013, L-027) aplicada a los filtros, estén a la vista o guardados detrás del chip del VIN. */
export function mapWoFilters(screen: WoScreenFilters, fn: (f: WoFiltersState) => WoFiltersState): WoScreenFilters {
  const current = screen.car ? screen.car.saved.filters : screen.filters
  const next = fn(current)
  if (next === current) return screen
  if (!screen.car) return { ...screen, filters: next }
  return { ...screen, car: { ...screen.car, saved: { ...screen.car.saved, filters: next } } }
}

// ---------------------------------------------------------------------------------------------------------------
// El pedido
// ---------------------------------------------------------------------------------------------------------------

export interface WorkOrdersRequestInput {
  /** Los dealers de la barra. Sin ninguno no hay pedido: la pantalla muestra «Select a dealer…». */
  dealerIds: readonly number[]
  range: WoRange
  screen: WoScreenFilters
  /** Qué filtros atados a una columna se ofrecen: uno que no se ofrece no viaja (§15). */
  visible: WoFilterVisibility
}

/**
 * El pedido de la lista y del resumen, con **los nombres exactos del DTO del Nest**. `null` sin dealer elegido. Los
 * vacíos no viajan. Con el auto de una fila (clic en el VIN) viajan solo los dealers y `idCar`.
 */
export function buildWorkOrdersRequest(input: WorkOrdersRequestInput): WorkOrdersRequest | null {
  const dealerIds = [...new Set(input.dealerIds)].filter((id) => Number.isInteger(id) && id > 0)
  if (dealerIds.length === 0) return null
  const { car, filters: f } = input.screen
  if (car) return { dealerIds, idCar: car.idCar }

  const { visible } = input
  const out: WorkOrdersRequest = { dealerIds }
  if (input.range.from && input.range.to) {
    out.dateFrom = input.range.from
    out.dateTo = input.range.to
  }
  const text = (key: WoTextKey) => f.text[key].trim()
  if (text('vin')) out.vin = text('vin')
  if (visible.stock && text('stock')) out.stock = text('stock')
  if (text('wo')) out.wo = text('wo')
  if (visible.status && f.status.length) out.statusIds = [...f.status]
  if (f.departments.length) out.departmentIds = [...f.departments]
  if (f.services.length) {
    out.serviceIds = [...f.services]
    if (f.flags.servicesOut) out.servicesOut = true
  }
  if (visible.contacts) {
    if (f.contact.salesperson) out.salespersonId = f.contact.salesperson.id
    if (f.contact.advisor) out.advisorId = f.contact.advisor.id
    if (f.contact.technician) out.technicianId = f.contact.technician.id
  }
  if (visible.price && WO_PRICE_RE.test(text('price'))) out.price = Number(text('price'))
  if (visible.ro && text('ro')) out.ro = text('ro')
  if (visible.po && text('po')) out.po = text('po')
  if (visible.tag && text('tag')) out.tag = text('tag')
  if (f.approved === 'approvedYes') out.approved = true
  if (f.approved === 'approvedNo') out.approved = false
  if (visible.inspection && f.approved === 'inspectedYes') out.inspected = true
  if (visible.inspection && f.approved === 'inspectedNo') out.inspected = false
  if (f.flags.ownWo) out.ownWo = true
  for (const key of WO_HAS_KEYS) if (f.has[key] !== 'all') out[key] = f.has[key] === 'with'
  if (f.flags.deleted) out.deleted = true
  if (f.flags.byCompleted) out.dateByCompleted = true
  if (f.flags.withoutPo) out.withoutPo = true
  if (f.flags.withoutRo) out.withoutRo = true
  if (f.flags.withoutStock) out.withoutStock = true
  if (visible.surveys) {
    if (f.flags.survey) out.survey = true
    if (f.flags.surveyResponse) out.surveyResponse = true
    if (f.flags.surveyIgnored) out.surveyIgnored = true
    if (f.flags.surveyText) out.surveyTextResponse = true
  }
  if (f.paid === 'paidYes') out.paid = true
  if (f.paid === 'paidNo') out.paid = false
  if (f.vinOrder) out.vinOrder = f.vinOrder
  return out
}
