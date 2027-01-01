/**
 * El rango de la barra en Work Orders (plans/plan-wo-v0-e0-preparacion, D2). Es de esa pantalla: arranca vacío («lo
 * abierto y lo de hoy», como legacy) y vuelve con el último elegido si no pasaron 30 minutos. Los dealers no van acá: son
 * los de todas las pantallas. Clave aparte de las de WO to be Billed y Reconciliations (`wo-header-memory.ts`): con una
 * compartida, una pantalla mostraría y pisaría el rango de la otra.
 */
import { WO_HEADER_MEMORY_MS } from './wo-header-memory'

export const WORK_ORDERS_HEADER_KEY = 'srs.workOrders.header'

/** `YYYY-MM-DD`, o los dos en `null` si no hay rango. */
export type WorkOrdersRange = { from: string | null; to: string | null }

const EMPTY: WorkOrdersRange = { from: null, to: null }

/** El rango con que abre la pantalla. */
export function readWorkOrdersRange(storage: Pick<Storage, 'getItem'> | undefined, now: number): WorkOrdersRange {
  try {
    const raw = storage?.getItem(WORK_ORDERS_HEADER_KEY)
    if (!raw) return EMPTY
    const saved = JSON.parse(raw) as { from?: unknown; to?: unknown; at?: unknown }
    if (typeof saved.at !== 'number' || now - saved.at >= WO_HEADER_MEMORY_MS) return EMPTY
    const ymd = (v: unknown) => (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
    const from = ymd(saved.from)
    return from ? { from, to: ymd(saved.to) ?? from } : EMPTY
  } catch {
    return EMPTY
  }
}

export function writeWorkOrdersRange(storage: Pick<Storage, 'setItem'> | undefined, range: WorkOrdersRange, now: number) {
  try {
    storage?.setItem(WORK_ORDERS_HEADER_KEY, JSON.stringify({ ...range, at: now }))
  } catch {
    /* sin almacenamiento: no se recuerda */
  }
}
