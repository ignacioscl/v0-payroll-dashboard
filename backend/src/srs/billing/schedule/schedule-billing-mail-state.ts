import type {
  ScheduleBillingMailStatus,
  ScheduleBillingRecipientResult,
  ScheduleBillingRunStatus,
} from '../../../features/schedule-billing-run/entity/schedule-billing-run.jobsentity'

/**
 * Las reglas del mail de una regla y día (plans/plan-schedule-billing-v0, D6). Funciones puras: el job las aplica sobre
 * la fila de `SCHEDULE_BILLING_RUN`.
 */

export type RecipientResults = Record<string, ScheduleBillingRecipientResult>

/** Solo una regla que generó con alcance válido tiene mail. */
export function hasMail(status: ScheduleBillingRunStatus): boolean {
  return status === 'generated' || status === 'nothing'
}

/**
 * Las direcciones de `emails` de la regla, como las separa legacy (coma), sin espacios en los bordes, sin vacías y sin
 * repetidas (sin importar mayúsculas: queda la primera aparición). Es la misma clave con que el PHP devuelve el
 * resultado (`XlsService::generateXlsxByInvoice`): pareja, cambiar las dos.
 */
export function ruleEmails(emails: string | null): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of String(emails ?? '').split(',')) {
    const e = raw.trim()
    if (e === '' || seen.has(e.toLowerCase())) continue
    seen.add(e.toLowerCase())
    out.push(e)
  }
  return out
}

/** Las direcciones pedidas con la clave de la regla (la de `ruleEmails`); en `foreign`, las que no están en la regla. */
export function canonicalRecipients(ruleList: string[], requested: string[]): { found: string[]; foreign: string[] } {
  const byLower = new Map(ruleList.map((e) => [e.toLowerCase(), e]))
  const found: string[] = []
  const foreign: string[] = []
  for (const r of requested) {
    const key = byLower.get(r.trim().toLowerCase())
    if (key === undefined) foreign.push(r)
    else if (!found.includes(key)) found.push(key)
  }
  return { found, foreign }
}

/**
 * Antes de llamar al PHP, cada destinatario que se va a intentar queda «dudoso» en la misma grabación de `sending`: si
 * el PHP no contesta o el proceso se corta, el registro dice a quién se intentó y nadie se cierra con el resultado de
 * otro. La respuesta del PHP los pisa con el resultado real.
 */
export function markAttempted(previous: RecipientResults, attempted: string[]): RecipientResults {
  const next: RecipientResults = { ...previous }
  for (const e of attempted) next[e] = 'doubtful'
  return next
}

/** Las que no se resolvieron solas y necesitan que alguien mire: dudosas y descartadas (D6, §8.5). */
export function attentionRecipients(results: RecipientResults): { doubtful: string[]; discarded: string[] } {
  const doubtful: string[] = []
  const discarded: string[] = []
  for (const [email, v] of Object.entries(results)) {
    if (v === 'doubtful') doubtful.push(email)
    else if (v === 'discarded') discarded.push(email)
  }
  return { doubtful, discarded }
}

export function parseResults(raw: string | null): RecipientResults {
  if (!raw) return {}
  try {
    const parsed = JSON.parse(raw)
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as RecipientResults) : {}
  } catch {
    return {}
  }
}

/** Lo nuevo pisa lo anterior dirección por dirección; lo que no se volvió a mandar queda como estaba. */
export function mergeResults(previous: RecipientResults, next: RecipientResults): RecipientResults {
  return { ...previous, ...next }
}

/**
 * El estado del mail según el resultado por destinatario: sin «no entregado» ni «dudoso» → `sent`; con alguno y al
 * menos un enviado → `partial`; si no → `failed`.
 */
export function mailStatusFrom(results: RecipientResults): Exclude<ScheduleBillingMailStatus, 'pending' | 'sending'> {
  const values = Object.values(results)
  const problems = values.filter((v) => v === 'not_delivered' || v === 'doubtful').length
  if (!problems) return 'sent'
  return values.includes('sent') ? 'partial' : 'failed'
}

/** Los únicos que se reintentan solos: «no entregado» (error antes del `DATA`). Lo dudoso nunca. */
export function retryRecipients(results: RecipientResults): string[] {
  return Object.entries(results)
    .filter(([, v]) => v === 'not_delivered')
    .map(([email]) => email)
}

/** Las direcciones con un resultado que no se resuelve solo (para el resumen y la alerta). */
export function doubtfulRecipients(results: RecipientResults): string[] {
  return Object.entries(results)
    .filter(([, v]) => v === 'doubtful')
    .map(([email]) => email)
}

/**
 * ¿La corrida tiene que entregar? `pending` siempre; `failed` / `partial` solo si queda alguien «no entregado». `sent`,
 * `unknown`, `suppressed` y `no_recipients`, nunca (D6).
 */
export function deliveryTargets(
  status: ScheduleBillingRunStatus,
  mailStatus: ScheduleBillingMailStatus | null,
  results: RecipientResults,
): { deliver: boolean; recipients?: string[] } {
  if (!hasMail(status)) return { deliver: false }
  if (mailStatus === 'pending') return { deliver: true }
  if (mailStatus === 'failed' || mailStatus === 'partial') {
    const retry = retryRecipients(results)
    return retry.length ? { deliver: true, recipients: retry } : { deliver: false }
  }
  return { deliver: false }
}

/** D13: `resend` admite solo estos estados del mail. */
export const RESEND_ALLOWED: ReadonlyArray<ScheduleBillingMailStatus> = ['unknown', 'sent', 'partial', 'failed']
