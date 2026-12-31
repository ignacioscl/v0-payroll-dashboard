import type { WorkOrdersConfig, WoViewFlags } from '@/lib/srs-work-orders-api'

/**
 * Qué ve el usuario en cada dealer (plans/plan-wo-v0-e1-lista, §7.3 y §15), con lo que trae `/config`:
 *
 * - **Una columna se dibuja si alguno de los dealers elegidos la permite.** Sin mapa por dealer valen las casillas del
 *   rol (`fallback`); con mapa, las de cada dealer (`byDealer`), y un dealer que no está en el mapa tiene todo en falso.
 * - **La celda y los íconos de cada fila se deciden con el dealer de esa WO** (`flagsForDealer`).
 *
 * El servidor ya manda vacías las celdas que el usuario no ve: esto decide solo qué se dibuja.
 */

export const WO_VIEW_FLAG_KEYS = [
  'viewPo',
  'viewRo',
  'viewSalesman',
  'viewPrice',
  'viewTotal',
  'viewAge',
  'viewTag',
  'viewStock',
  'hasQtyOwnColumn',
  'viewFiltersTvScreen',
  'viewIconsColumn',
  'hasStatusIcon',
  'hasPrintIcon',
  'hasPromiseDateIcon',
  'hasObsIcon',
  'hasViewEditIcon',
  'hasTrashIcon',
  'hasDamageIcon',
  'hasMapIcon',
  'hasSurveyIcon',
] as const satisfies readonly (keyof WoViewFlags)[]

const flagsOf = (value: boolean): WoViewFlags =>
  Object.fromEntries(WO_VIEW_FLAG_KEYS.map((key) => [key, value])) as unknown as WoViewFlags

/** Todo en falso: un dealer que no está en el mapa, o la pantalla todavía sin `/config`. */
export const NO_VIEW_FLAGS: WoViewFlags = flagsOf(false)

type View = WorkOrdersConfig['view']

/** Las casillas que valen para las WO de un dealer. */
export function flagsForDealer(view: View | null | undefined, idDealer: number): WoViewFlags {
  if (!view) return NO_VIEW_FLAGS
  if (!view.hasMap || !view.byDealer) return view.fallback
  return view.byDealer[String(idDealer)] ?? NO_VIEW_FLAGS
}

/** Las casillas de la tabla entera: cada una vale si la tiene alguno de los dealers elegidos. */
export function flagsForDealers(view: View | null | undefined, dealerIds: readonly number[]): WoViewFlags {
  if (!view) return NO_VIEW_FLAGS
  if (!view.hasMap || !view.byDealer) return view.fallback
  const all = dealerIds.map((id) => flagsForDealer(view, id))
  return Object.fromEntries(WO_VIEW_FLAG_KEYS.map((key) => [key, all.some((flags) => flags[key])])) as unknown as WoViewFlags
}

/**
 * Los filtros que viven en el encabezado de una columna (§15): se ofrecen solo si esa columna se ve en algún dealer
 * elegido. Los de encuesta, con «Work Orders > View Survey Response»; las dos opciones de inspección de Approved, solo si
 * la empresa tiene inspección final. El servidor ignora igual un filtro por lo que el usuario no ve.
 */
export interface WoFilterVisibility {
  stock: boolean
  status: boolean
  contacts: boolean
  price: boolean
  ro: boolean
  po: boolean
  tag: boolean
  surveys: boolean
  inspection: boolean
}

/** Nada atado a una columna se ofrece (la pantalla todavía no sabe qué ve el usuario). */
export const NO_FILTER_VISIBILITY: WoFilterVisibility = {
  stock: false,
  status: false,
  contacts: false,
  price: false,
  ro: false,
  po: false,
  tag: false,
  surveys: false,
  inspection: false,
}

/**
 * Todo se manda: para el pedido que sale antes de conocer `/config`. No abre nada: el servidor ignora el filtro de una
 * columna que el usuario no ve.
 */
export const ALL_FILTERS_VISIBLE: WoFilterVisibility = {
  stock: true,
  status: true,
  contacts: true,
  price: true,
  ro: true,
  po: true,
  tag: true,
  surveys: true,
  inspection: true,
}

export function filterVisibility(config: WorkOrdersConfig | null | undefined, dealerIds: readonly number[]): WoFilterVisibility {
  if (!config) return NO_FILTER_VISIBILITY
  const flags = flagsForDealers(config.view, dealerIds)
  return {
    stock: flags.viewStock,
    status: flags.hasStatusIcon,
    contacts: flags.viewSalesman,
    price: flags.viewPrice,
    ro: flags.viewRo,
    po: flags.viewPo,
    tag: flags.viewTag,
    surveys: config.permissions.surveyFilters,
    inspection: config.company.hasFinalInspect,
  }
}
