import { WO_LIST_DEFAULT_PAGE_SIZE, WO_LIST_PAGE_SIZES, WO_LIST_STATUS_IDS, type WoListPageSize } from '@/lib/srs-work-orders-api'
import { WO_TEXT_MAX, type WoApprovedFilter, type WoFiltersState } from '@/lib/work-orders/wo-filters-state'

/**
 * Lo que la lista de Work Orders recuerda en el navegador (plans/plan-wo-v0-e1-lista, §7.7 y §15):
 *
 * - **Mientras dure la pestaña** (`sessionStorage`), lo mismo que recuerda legacy (L-133): VIN, Stock, WO, estado,
 *   Approved, departamentos, servicios y «Filtering Out». **No** se recuerdan Price, RO, PO, TAG, SP/SA/Tech, las
 *   casillas, Paid ni el orden por VIN.
 * - **Entre visitas** (`localStorage`, L-134): «Filter Date by Completed» y «Rows»; y, solo en PRO, cómo se ven los
 *   íconos de la fila (la ruedita de la tabla).
 *
 * **La clave lleva usuario y empresa**: lo guardado por una cuenta, o para una empresa, no lo lee otra.
 * El rango de la barra tiene su propia memoria de 30 minutos (`lib/filters/work-orders-header-memory.ts`).
 */

type StorageLike = Pick<Storage, 'getItem' | 'setItem'> | null | undefined

const scope = (idUser: number, idCompany: number) => `u${idUser}.c${idCompany}`
export const woFiltersMemoryKey = (idUser: number, idCompany: number) => `srs.workOrders.filters.${scope(idUser, idCompany)}`
export const woPrefsKey = (idUser: number, idCompany: number) => `srs.workOrders.prefs.${scope(idUser, idCompany)}`

const APPROVED: readonly WoApprovedFilter[] = ['', 'approvedYes', 'approvedNo', 'inspectedYes', 'inspectedNo']

/** Los nombres de los departamentos y servicios elegidos (`d<id>` / `s<id>`), para que los chips no queden en «#id». */
export type WoLookupNames = Record<string, string>

export interface WoFiltersMemory {
  vin: string
  stock: string
  wo: string
  status: number[]
  approved: WoApprovedFilter
  departments: number[]
  services: number[]
  servicesOut: boolean
  names: WoLookupNames
}

/** De los filtros, lo que se recuerda. */
export function woFiltersMemoryOf(f: WoFiltersState, names: WoLookupNames): WoFiltersMemory {
  const chosen = new Set([...f.departments.map((id) => `d${id}`), ...f.services.map((id) => `s${id}`)])
  return {
    vin: f.text.vin,
    stock: f.text.stock,
    wo: f.text.wo,
    status: [...f.status],
    approved: f.approved,
    departments: [...f.departments],
    services: [...f.services],
    servicesOut: f.flags.servicesOut,
    names: Object.fromEntries(Object.entries(names).filter(([key]) => chosen.has(key))),
  }
}

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.slice(0, max) : '')
const ids = (value: unknown): number[] =>
  Array.isArray(value) ? [...new Set(value.filter((id): id is number => Number.isInteger(id) && id > 0))] : []

/** Lo guardado, validado campo por campo (lo que no tiene la forma esperada vuelve vacío). `null` si no hay nada. */
export function readWoFiltersMemory(storage: StorageLike, key: string): WoFiltersMemory | null {
  let raw: unknown
  try {
    const saved = storage?.getItem(key)
    if (!saved) return null
    raw = JSON.parse(saved)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const data = raw as Record<string, unknown>
  const names =
    data.names && typeof data.names === 'object'
      ? Object.fromEntries(Object.entries(data.names as Record<string, unknown>).filter(([, v]) => typeof v === 'string'))
      : {}
  return {
    vin: text(data.vin, WO_TEXT_MAX.vin),
    stock: text(data.stock, WO_TEXT_MAX.stock),
    wo: text(data.wo, WO_TEXT_MAX.wo),
    status: ids(data.status).filter((id) => (WO_LIST_STATUS_IDS as readonly number[]).includes(id)),
    approved: APPROVED.includes(data.approved as WoApprovedFilter) ? (data.approved as WoApprovedFilter) : '',
    departments: ids(data.departments),
    services: ids(data.services),
    servicesOut: data.servicesOut === true,
    names: names as WoLookupNames,
  }
}

export function writeWoFiltersMemory(storage: StorageLike, key: string, memory: WoFiltersMemory): void {
  try {
    storage?.setItem(key, JSON.stringify(memory))
  } catch {
    /* sin lugar o sin permiso: la pantalla sigue, sin recordar */
  }
}

/** Los filtros con lo recordado puesto encima. */
export function restoreWoFilters(base: WoFiltersState, memory: WoFiltersMemory | null): WoFiltersState {
  if (!memory) return base
  return {
    ...base,
    text: { ...base.text, vin: memory.vin, stock: memory.stock, wo: memory.wo },
    status: memory.status,
    approved: memory.approved,
    departments: memory.departments,
    services: memory.services,
    flags: { ...base.flags, servicesOut: memory.servicesOut },
  }
}

/** Los íconos de la fila: en un solo ícono que los despliega (de fábrica), o todos a la vista. */
export const WO_ICONS_VIEWS = ['grouped', 'full'] as const
export type WoIconsView = (typeof WO_ICONS_VIEWS)[number]

export interface WoPrefs {
  /** «Filter Date by Completed». */
  byCompleted: boolean
  /** «Rows»: cuántas WO trae cada tanda. */
  rows: WoListPageSize
  icons: WoIconsView
}

export const DEFAULT_WO_PREFS: WoPrefs = { byCompleted: false, rows: WO_LIST_DEFAULT_PAGE_SIZE, icons: 'grouped' }

export function readWoPrefs(storage: StorageLike, key: string): WoPrefs {
  try {
    const saved = storage?.getItem(key)
    if (!saved) return DEFAULT_WO_PREFS
    const data = JSON.parse(saved) as Record<string, unknown> | null
    if (!data || typeof data !== 'object') return DEFAULT_WO_PREFS
    const rows = (WO_LIST_PAGE_SIZES as readonly number[]).includes(data.rows as number)
      ? (data.rows as WoListPageSize)
      : WO_LIST_DEFAULT_PAGE_SIZE
    return { byCompleted: data.byCompleted === true, rows, icons: data.icons === 'full' ? 'full' : 'grouped' }
  } catch {
    return DEFAULT_WO_PREFS
  }
}

export function writeWoPrefs(storage: StorageLike, key: string, prefs: WoPrefs): void {
  try {
    storage?.setItem(key, JSON.stringify(prefs))
  } catch {
    /* sin lugar o sin permiso: la pantalla sigue, sin recordar */
  }
}
