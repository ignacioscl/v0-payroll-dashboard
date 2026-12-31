import type { WorkOrderReminder, WorkOrderRow, WorkOrdersRequest, WoViewFlags } from '@/lib/srs-work-orders-api'

/**
 * Los avisos de la lista y el refresco (plans/plan-wo-v0-e1-lista, T10; §7.6 y §7.7), en funciones puras con su test
 * (`wo-notices.test.ts`).
 */

type RequiredRow = Pick<WorkOrderRow, 'hasSemiReq' | 'ro' | 'po' | 'stockNumber' | 'roSemiReq' | 'poSemiReq' | 'stockSemiReq'>
const empty = (value: string | null) => !(value ?? '').trim()

/**
 * «WO con campos obligatorios vacíos» (L-119): se cuenta **sobre las filas cargadas**, como hoy cuenta la página. Qué
 * es un semi obligatorio vacío lo dice el servidor (`hasSemiReq`: RO o PO en un dealer del usuario, Stock donde ve el
 * Stock); acá se suma solo «y esa columna está a la vista» (alguno de los dealers elegidos la permite).
 */
export function countWoRequiredEmpty(rows: readonly RequiredRow[], table: Pick<WoViewFlags, 'viewRo' | 'viewPo' | 'viewStock'>): number {
  return rows.filter(
    (row) =>
      row.hasSemiReq &&
      ((table.viewRo && row.roSemiReq && empty(row.ro)) ||
        (table.viewPo && row.poSemiReq && empty(row.po)) ||
        (table.viewStock && row.stockSemiReq && empty(row.stockNumber))),
  ).length
}

/** Los Service Reminders que van como cartel: llegó la hora y hoy no hay ninguna WO de ese servicio (`count === 0`). */
export function activeWoReminders(reminders: readonly WorkOrderReminder[]): WorkOrderReminder[] {
  return reminders.filter((r) => r.count === 0 && r.name.trim() !== '')
}

export const woReminderKey = (r: Pick<WorkOrderReminder, 'idDealer' | 'idService'>): string => `${r.idDealer}-${r.idService}`

/** Hasta cuántos recordatorios van como cartel suelto; con más, además, el botón que abre la ventana con todos. */
export const WO_REMINDER_BANNERS = 3

/**
 * Qué se ve de los recordatorios: los primeros tres que el usuario no ocultó con un clic, y si hay más de tres, el
 * botón «Reminders (N)» con la cantidad de todos.
 */
export function woReminderView(
  reminders: readonly WorkOrderReminder[],
  hidden: ReadonlySet<string>,
): { banners: WorkOrderReminder[]; all: WorkOrderReminder[]; showAllButton: boolean } {
  const all = activeWoReminders(reminders)
  const banners = all.slice(0, WO_REMINDER_BANNERS).filter((r) => !hidden.has(woReminderKey(r)))
  return { banners, all, showAllButton: all.length > WO_REMINDER_BANNERS }
}

/**
 * El filtro «solo las WO con servicios agregados» (el clic en el aviso). No es del panel: Reset no lo toca, y con la
 * lista filtrada por un auto (clic en el VIN) queda suspendido, como todo lo demás (§15).
 */
export function withServicesAdded(request: WorkOrdersRequest | null, onlyAdded: boolean): WorkOrdersRequest | null {
  if (!request || !onlyAdded || request.idCar !== undefined) return request
  return { ...request, onlyServicesAdded: true }
}

/** Los segundos del refresco que acepta el Nest (`WO_LIST_REFRESH_SECONDS`: 30 a 86400). */
const REFRESH_MIN_SECONDS = 30
const REFRESH_MAX_SECONDS = 86_400

/**
 * Cada cuánto se refresca sola la lista, en milisegundos; `null` = no se arma el reloj. Solo con la casilla marcada, la
 * pantalla ya pidiendo, y un valor de `/config` dentro de lo que acepta el servidor.
 */
export function woRefreshIntervalMs(input: { checked: boolean; active: boolean; seconds: number | null | undefined }): number | null {
  const { checked, active, seconds } = input
  if (!checked || !active || typeof seconds !== 'number' || !Number.isFinite(seconds)) return null
  if (seconds < REFRESH_MIN_SECONDS || seconds > REFRESH_MAX_SECONDS) return null
  return Math.round(seconds * 1000)
}

/** Al cumplirse el tiempo se refresca solo si la pestaña del navegador está a la vista. */
export function woRefreshTickRuns(visibility: string): boolean {
  return visibility === 'visible'
}
