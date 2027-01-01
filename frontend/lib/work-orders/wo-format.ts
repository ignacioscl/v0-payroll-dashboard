import { woUsDateTime, woUsTime } from '@/lib/format-db-datetime'
import {
  WO_STATUS_ARRIVED,
  WO_STATUS_COMPLETED,
  WO_STATUS_IN_PROCESS,
  WO_STATUS_IN_TRANSIT,
  WO_STATUS_PAUSE,
  type WorkOrderRow,
  type WorkOrderService,
  type WoViewFlags,
} from '@/lib/srs-work-orders-api'

/**
 * Cómo se dibuja cada celda de la lista de Work Orders (plans/plan-wo-v0-e1-lista, T8; inventario L-055 a L-073), en
 * funciones puras con su test. Las fechas salen del texto de la base, sin pasar por `Date`.
 */

export type WoStatusKey = 'inTransit' | 'arrived' | 'inProcess' | 'completed' | 'pause'

const STATUS_KEYS: Record<number, WoStatusKey> = {
  [WO_STATUS_IN_TRANSIT]: 'inTransit',
  [WO_STATUS_ARRIVED]: 'arrived',
  [WO_STATUS_IN_PROCESS]: 'inProcess',
  [WO_STATUS_COMPLETED]: 'completed',
  [WO_STATUS_PAUSE]: 'pause',
}

/** La clave del texto de un estado (`workOrders.status.*`); `null` para un estado que la pantalla no conoce. */
export function woStatusKey(statusId: number): WoStatusKey | null {
  return STATUS_KEYS[statusId] ?? null
}

/** Debajo del VIN (L-056): Year / Make / Model / Color, con «N/A» donde no hay dato. */
export function woCarLine(row: Pick<WorkOrderRow, 'carYear' | 'carMake' | 'carModel' | 'carColor'>): string {
  const part = (value: string | number | null) => (value === null || String(value).trim() === '' ? 'N/A' : String(value))
  return [part(row.carYear), part(row.carMake), part(row.carModel), part(row.carColor)].join(' / ')
}

const QTY_SUFFIX = / \(\d+(?:\.\d+)?\)$/

/**
 * El nombre de un servicio (L-062): la base le pega ` (cantidad)` cuando es mayor a 1. Si el dealer de la WO muestra la
 * cantidad en su propia columna Qty, ese final se saca.
 */
export function woServiceName(service: Pick<WorkOrderService, 'name'>, qtyInOwnColumn: boolean): string {
  return qtyInOwnColumn ? service.name.replace(QTY_SUFFIX, '') : service.name
}

/** La columna Qty (L-063): la suma de las cantidades, sin ceros de más (`2`, `2.5`). */
export function woQtyTotal(services: readonly Pick<WorkOrderService, 'qty'>[]): string {
  const total = services.reduce((sum, s) => sum + (Number.isFinite(s.qty) ? s.qty : 0), 0)
  return String(Math.round(total * 100) / 100)
}

/** «Promise:» de la columna Age (L-068): solo la hora si la promesa es hoy; si no, fecha y hora. */
export function woPromiseText(row: Pick<WorkOrderRow, 'promiseAt' | 'promiseIsToday'>): string {
  if (!row.promiseAt) return ''
  return row.promiseIsToday ? woUsTime(row.promiseAt) : woUsDateTime(row.promiseAt)
}

/** RO# / PO# semi obligatorio y vacío (L-066, D-O): la celda va en rojo aunque el usuario no vea el valor. */
export function woRequiredEmpty(row: Pick<WorkOrderRow, 'ro' | 'po' | 'roSemiReq' | 'poSemiReq'>, field: 'ro' | 'po'): boolean {
  const value = field === 'ro' ? row.ro : row.po
  const required = field === 'ro' ? row.roSemiReq : row.poSemiReq
  return required && !(value ?? '').trim()
}

/** La cámara (L-081): la WO tiene fotos, o tiene daños y el dealer de la WO tiene la casilla de daños. */
export function woShowsCamera(row: Pick<WorkOrderRow, 'photosCount' | 'damage'>, flags: Pick<WoViewFlags, 'hasDamageIcon'>): boolean {
  return row.photosCount > 0 || (Boolean(row.damage) && flags.hasDamageIcon)
}

/** El fondo de la fila: la WO eliminada (L-071) y la fila pintada por la promesa (L-072; la calcula el servidor). */
export function woRowTone(row: Pick<WorkOrderRow, 'deleted' | 'rowHighlight'>): 'deleted' | 'yellow' | 'orange' | null {
  if (row.deleted) return 'deleted'
  return row.rowHighlight
}

export interface WoApprovedLine {
  kind: 'approved' | 'inspected' | 'internalInspected'
  name: string
  date: string
}

/**
 * El tooltip de la columna Approved (L-069, §16 M2): «Approved By», «Inspected By» e «Internal Inspected By», cada uno
 * con su fecha si existe. Las inspecciones se nombran solo cuando están resueltas (aprobada o rechazada).
 */
export function woApprovedLines(
  row: Pick<
    WorkOrderRow,
    | 'approved'
    | 'approverName'
    | 'approvedAt'
    | 'inspected'
    | 'inspectedByName'
    | 'inspectedAt'
    | 'internalInspected'
    | 'internalInspectedByName'
    | 'internalInspectedAt'
  >,
): WoApprovedLine[] {
  const lines: WoApprovedLine[] = []
  const resolved = (value: number | null) => value === 0 || value === 1
  if (row.approved === true && row.approverName) {
    lines.push({ kind: 'approved', name: row.approverName, date: woUsDateTime(row.approvedAt) })
  }
  if (resolved(row.inspected) && row.inspectedByName) {
    lines.push({ kind: 'inspected', name: row.inspectedByName, date: woUsDateTime(row.inspectedAt) })
  }
  if (resolved(row.internalInspected) && row.internalInspectedByName) {
    lines.push({ kind: 'internalInspected', name: row.internalInspectedByName, date: woUsDateTime(row.internalInspectedAt) })
  }
  return lines
}
