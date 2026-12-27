/**
 * Qué filtros muestra la barra de arriba en cada pantalla (plans/plan-buenas-practicas-v0, 4.7). Una fila por ruta:
 * agregar una pantalla con otra barra es sumar una fila, no tocar `header.tsx`. Se aparta de «desde la pantalla» de la
 * regla global (D13): la barra se dibuja en el servidor antes que la pantalla, y con un contexto saltaría al hidratar.
 */
import { isDevEnvironment } from '@/lib/navigation'

export type HeaderDateFilter = 'range' | 'invoice' | 'year' | 'month' | 'sunday' | 'woToBeBilled' | 'workOrders' | null

/** De qué pantalla son los distritos: cada una los pide con su permiso (`components/filters/district-multi-select.tsx`). */
export type DistrictSource = 'invoices' | 'workOrders'

export interface HeaderFilters {
  /** Buscador de empleado (Expenses tiene sus propios combos: no lo usa). */
  search: boolean
  /** Distritos (Invoices y Work Orders). `false`: la pantalla no los tiene. */
  district: DistrictSource | false
  /**
   * `invoice`: período de la factura con Range/From/Until; `year`: combo de años; `month`: combo de mes; `sunday`: un
   * domingo («As of» de Open Invoices); `woToBeBilled`: el rango propio de WO to be Billed, que puede quedar vacío;
   * `workOrders`: el rango propio de Work Orders, que arranca vacío («lo abierto y lo de hoy») y se recuerda 30 minutos,
   * con los dealers de todas las pantallas (plans/plan-wo-v0-e0-preparacion, D2); `null`: nada.
   */
  date: HeaderDateFilter
  /** Tope del rango de fechas, en años (Punch Report: 1). */
  maxRangeYears?: number
  /**
   * `woToBeBilled`: el combo de dealers de a uno y el calendario con el dealer y el rango propios de la pantalla
   * (`woDealers` / `woDateRange` del contexto): WO to be Billed (se recuerdan 30 minutos) y Reconciliations (el dealer
   * se recuerda igual; el rango arranca siempre vacío).
   */
  dealer?: 'woToBeBilled'
  /** Solo la maqueta de Work Orders: los dealers y los distritos salen de `headerSample` del contexto, no del servidor. */
  sample?: true
}

const DEFAULT_FILTERS: HeaderFilters = { search: true, district: false, date: 'range' }

const under = (href: string) => (pathname: string) => pathname === href || pathname.startsWith(`${href}/`)
const exactly = (href: string) => (pathname: string) => pathname === href

const WORK_ORDERS: HeaderFilters = { search: false, district: 'workOrders', date: 'workOrders' }

/** La maqueta de Work Orders (plans/plan-wo-v0-e0-preparacion, T3): existe solo en desarrollo. */
export const WORK_ORDERS_MOCK_HREF = '/components/work-orders-mock'

const ROWS: { matches: (pathname: string) => boolean; filters: HeaderFilters; devOnly?: true }[] = [
  // Work Orders: varios dealers (los de todas las pantallas), distritos y su rango, que puede quedar vacío.
  { matches: under('/work-orders'), filters: WORK_ORDERS },
  // La barra se dibuja por fuera del control que cierra las rutas de desarrollo: en un build esta fila no existe, o quien
  // escriba la dirección vería la barra de Work Orders sobre «Access denied» y cambiaría sus dealers.
  { matches: under(WORK_ORDERS_MOCK_HREF), filters: { ...WORK_ORDERS, sample: true }, devOnly: true },
  { matches: under('/billing/invoices'), filters: { search: true, district: 'invoices', date: 'invoice' } },
  // WO to be Billed: su dealer (de a uno) y su rango, vacíos al entrar como legacy; sin buscador ni distritos.
  { matches: under('/billing/wo-to-be-billed'), filters: { search: false, district: false, date: 'woToBeBilled', dealer: 'woToBeBilled' } },
  // Reconciliations: el mismo combo de un dealer a la vez y su rango (sobre la Check Date), que arranca vacío al entrar
  // (plans/plan-reconciliations-v0, P7 y §2 fila 2). Lo de cada pantalla se recuerda aparte (`enterWoToBeBilled`).
  { matches: under('/billing/reconciliations'), filters: { search: false, district: false, date: 'woToBeBilled', dealer: 'woToBeBilled' } },
  { matches: under('/roles'), filters: { search: true, district: false, date: null } },
  { matches: under('/expenses'), filters: { search: false, district: false, date: 'range' } },
  { matches: under('/issues'), filters: { search: true, district: false, date: 'range', maxRangeYears: 1 } },
  { matches: exactly('/reports/income-by-dealer'), filters: { search: true, district: false, date: 'year' } },
  { matches: exactly('/reports/monthly-closing'), filters: { search: true, district: false, date: 'month' } },
  { matches: exactly('/reports/window-tint-closing'), filters: { search: true, district: false, date: 'month' } },
  // Open Invoices: el domingo «As of» va en la barra, como el mes de Monthly Closing (Ignacio, 18/11/2026). La
  // comparación de una foto usa el As of de la foto: sin fecha.
  { matches: exactly('/reports/open-invoices'), filters: { search: true, district: false, date: 'sunday' } },
  { matches: under('/reports/open-invoices'), filters: { search: true, district: false, date: null } },
]

export function getHeaderFilters(pathname: string, isDev = isDevEnvironment()): HeaderFilters {
  return ROWS.find((row) => (isDev || !row.devOnly) && row.matches(pathname))?.filters ?? DEFAULT_FILTERS
}

/** El botón del calendario de WO to be Billed: «Generate Invoice» sin rango lo abre (lleva al campo que falta). */
export const WO_DATE_TRIGGER = 'wo-to-be-billed-date-range'
