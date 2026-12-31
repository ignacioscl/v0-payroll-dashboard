import type { WoToBeBilledRow, WoServiceDetail } from '@/lib/srs-wo-to-be-billed-api'
import { WO_STATUS_COMPLETED } from '@/lib/srs-wo-to-be-billed-api'

/**
 * Cómo legacy dibuja las celdas de la solapa (plans/plan-wo-to-be-billed-v0, T9), en funciones puras con su test.
 */

/** Age: `HH:MM` de `CARFLOW_GET_WORKED_TIME_BY_WO` pasado a días, horas y minutos (`Invoice::getParseTime`). */
export type WoAgeParts = { day: number; hour: number; minute: number }

export function woAgeParts(timeWorked: string | null): WoAgeParts | null {
  if (!timeWorked || !timeWorked.includes(':')) return null
  const [h, m] = timeWorked.split(':')
  const hours = Number(h)
  const minutes = Number(m)
  if (!Number.isFinite(hours) || !Number.isFinite(minutes)) return null
  const total = hours * 3600 + minutes * 60
  return {
    day: Math.floor(total / 86400),
    hour: Math.floor((total % 86400) / 3600),
    minute: Math.floor((total % 3600) / 60),
  }
}

/**
 * El texto de Age de legacy (`parseDiffDate2Screen`, `app.commons.js:1202-1220`): «1D 2H 3M», o «N Minutes» si solo hay
 * minutos, o «Now»; vacío si es «Now» y la WO está Completed (`app.binvoice_main_table.js:286-297`).
 */
export function formatWoAge(
  timeWorked: string | null,
  idWorkflow: number,
  texts: { minutes: (n: number) => string; minute: string; now: string },
): string {
  const parts = woAgeParts(timeWorked)
  const out: string[] = []
  if (parts?.day) out.push(`${parts.day}D`)
  if (parts?.hour) out.push(`${parts.hour}H`)
  if (parts?.minute) {
    if (out.length) out.push(`${parts.minute}M`)
    else out.push(parts.minute === 1 ? texts.minute : texts.minutes(parts.minute))
  }
  if (out.length) return out.join(' ')
  return idWorkflow === WO_STATUS_COMPLETED ? '' : texts.now
}

/**
 * Services: los nombres, con los pendientes en negrita **solo si la WO tiene otro servicio ya facturado**
 * (`serviceColumnV2`, `app.invoice_global.js:113-133`).
 */
export function woServicesDisplay(services: WoServiceDetail[]): Array<{ name: string; pending: boolean }> {
  const someInvoiced = services.some((s) => s.idStatement != null)
  return services.map((s) => ({
    name: String(s.nombre ?? ''),
    pending: someInvoiced && s.idStatement == null,
  }))
}

export type WoApprovedDisplay =
  | { kind: 'none' }
  | { kind: 'notApproved'; note: string }
  | { kind: 'approved'; approver: string; date: string | null }
  | {
      kind: 'car'
      color: 'gray' | 'red' | 'green'
      approver: string | null
      approvedDate: string | null
      inspector: string | null
      inspectedDate: string | null
      internalInspector: string | null
      internalInspectedDate: string | null
    }

/**
 * La columna Approved de legacy (`approbeColumn`, `app.invoice_global.js:157-259`), sin el clic (en esta solapa no
 * hace nada): cruz roja, tilde verde o el auto de la inspección con su color.
 */
export function woApprovedDisplay(row: WoToBeBilledRow): WoApprovedDisplay {
  const completed = row.idWorkflow === WO_STATUS_COMPLETED
  const anyInspect = row.hasFinalInspect || row.hasInternalInspect
  if (row.approved === 0) return { kind: 'notApproved', note: row.unapproveNote ?? '' }
  if (row.approved === 1) {
    const approved = { kind: 'approved' as const, approver: row.approverName ?? '', date: row.approvedDate }
    if (!anyInspect || !completed) return approved
    if (row.inspected == null && row.internalInspected == null) return approved
  }
  if ((row.approved == null || row.approved === 1) && anyInspect && completed) {
    if (row.inspected != null || row.internalInspected != null) {
      let color: 'gray' | 'red' | 'green'
      const internal = row.internalInspected
      if (row.inspected == null) color = internal === -1 ? 'gray' : internal === 0 ? 'red' : 'green'
      else if (internal === -1) color = 'gray'
      else if (internal === 0) color = 'red'
      else color = row.inspected === -1 ? 'gray' : row.inspected === 0 ? 'red' : 'green'
      return {
        kind: 'car',
        color,
        approver: row.approved != null ? (row.approverName ?? '') : null,
        approvedDate: row.approved != null ? row.approvedDate : null,
        inspector: row.inspected === 1 || row.inspected === 0 ? (row.inspectorName ?? '') : null,
        inspectedDate: row.inspected === 1 || row.inspected === 0 ? row.inspectedDate : null,
        internalInspector:
          row.internalInspected === 1 || row.internalInspected === 0 ? (row.internalInspectorName ?? '') : null,
        internalInspectedDate:
          row.internalInspected === 1 || row.internalInspected === 0 ? row.internalInspectedDate : null,
      }
    }
  }
  return { kind: 'none' }
}

/**
 * Las fechas de la base, desde el texto y sin pasar por `Date`: viven en `lib/format-db-datetime.ts` (lugar común, también
 * de Work Orders). Se reexportan acá para que WO to be Billed y Reconciliations sigan importando de este archivo.
 */
export { woUsDate, woUsDateTime } from '@/lib/format-db-datetime'
