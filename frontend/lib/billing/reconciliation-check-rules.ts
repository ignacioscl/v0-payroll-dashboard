/**
 * Los datos del cheque (plans/plan-reconciliations-v0, D16). **Pareja** de
 * `backend/src/srs/billing/reconciliation-check-rules.ts`: las mismas reglas y los mismos textos en las dos puntas (regla
 * global «validar el dato real»). Un cambio en una va en la otra en el mismo cambio; lo controla
 * `reconciliation-check-rules.test.ts`, que compara los dos archivos. Tamaños del DDL de `BILLING`: `check_number varchar(64)`, `amount decimal(10,2)`,
 * `observation varchar(4000)`, `fecha date`.
 *
 * **En un cheque existente se valida solo lo que cambia**: los 3 Check # no enteros, los montos negativos y las fechas
 * absurdas que ya están en la base se pueden seguir guardando si no se tocan.
 */

export const CHECK_NUMBER_MAX = 64
export const CHECK_AMOUNT_MAX = 99_999_999.99
export const CHECK_NOTES_MAX = 4000
export const CHECK_DATE_MIN = '2000-01-01'

export const MSG_CHECK_NUMBER_REQUIRED = 'Enter the check number.'
export const MSG_CHECK_NUMBER_DIGITS = 'The check number can only have digits.'
export const MSG_CHECK_NUMBER_LONG = `The check number can have up to ${CHECK_NUMBER_MAX} digits.`
export const MSG_CHECK_AMOUNT_REQUIRED = 'Enter the check amount.'
export const MSG_CHECK_AMOUNT_RANGE = 'The amount has to be between 0.00 and 99,999,999.99, with up to two decimals.'
export const MSG_CHECK_DATE_REQUIRED = 'Enter the check date.'
export const MSG_CHECK_DATE_RANGE = 'The check date has to be a real date between 2000-01-01 and one year from today.'
export const MSG_CHECK_NOTES_LONG = `Notes can have up to ${CHECK_NOTES_MAX} characters.`
/** `BILLING.observation` y `LOG_CHANGE.desc_json` son `utf8mb3`: un carácter de 4 bytes (un emoji) no se puede guardar. */
export const MSG_CHECK_NOTES_CHARS = 'Notes cannot have emoji or other special symbols.'
export const msgCheckExists = (checkNumber: string) => `Check # ${checkNumber} already exists for this dealer.`

export type CheckFields = {
  checkNumber: string | null
  checkDate: string | null
  amount: number | null
  notes: string | null
}

export type CheckFieldError = { field: keyof CheckFields; message: string }

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/

function isRealDate(value: string): boolean {
  const m = ISO_DATE.exec(value)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  const dt = new Date(Date.UTC(y, mo - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d
}

/** Hoy + 1 año, `YYYY-MM-DD` (el tope de la fecha del cheque). */
export function checkDateMax(today: string): string {
  const [y, m, d] = today.split('-').map(Number)
  const dt = new Date(Date.UTC(y + 1, m - 1, d))
  return dt.toISOString().slice(0, 10)
}

function hasTwoDecimalsAtMost(value: number): boolean {
  return Math.abs(Math.round(value * 100) - value * 100) < 1e-6
}

/** Las reglas de un campo. `today` es la fecha de hoy `YYYY-MM-DD` (la del servidor en la API, la del navegador en el form). */
export function checkFieldError(field: keyof CheckFields, value: CheckFields[keyof CheckFields], today: string): string | null {
  if (field === 'checkNumber') {
    const v = (value as string | null)?.trim() ?? ''
    if (!v) return MSG_CHECK_NUMBER_REQUIRED
    if (!/^\d+$/.test(v)) return MSG_CHECK_NUMBER_DIGITS
    if (v.length > CHECK_NUMBER_MAX) return MSG_CHECK_NUMBER_LONG
    return null
  }
  if (field === 'amount') {
    const v = value as number | null
    if (v == null || !Number.isFinite(v)) return MSG_CHECK_AMOUNT_REQUIRED
    if (v < 0 || v > CHECK_AMOUNT_MAX || !hasTwoDecimalsAtMost(v)) return MSG_CHECK_AMOUNT_RANGE
    return null
  }
  if (field === 'checkDate') {
    const v = (value as string | null)?.trim() ?? ''
    if (!v) return MSG_CHECK_DATE_REQUIRED
    if (!isRealDate(v) || v < CHECK_DATE_MIN || v > checkDateMax(today)) return MSG_CHECK_DATE_RANGE
    return null
  }
  const v = (value as string | null) ?? ''
  if (v.length > CHECK_NOTES_MAX) return MSG_CHECK_NOTES_LONG
  if (/[\u{10000}-\u{10FFFF}]/u.test(v)) return MSG_CHECK_NOTES_CHARS
  return null
}

/**
 * Los errores de los datos del cheque. Sin `current` (alta) se valida todo; con `current` (un cheque existente), solo
 * los campos que cambian.
 */
export function checkFieldsErrors(next: CheckFields, today: string, current?: CheckFields): CheckFieldError[] {
  const fields: Array<keyof CheckFields> = ['checkNumber', 'checkDate', 'amount', 'notes']
  const errors: CheckFieldError[] = []
  for (const field of fields) {
    if (current && sameValue(field, next[field], current[field])) continue
    const message = checkFieldError(field, next[field], today)
    if (message) errors.push({ field, message })
  }
  return errors
}

export function sameValue(field: keyof CheckFields, a: unknown, b: unknown): boolean {
  if (field === 'amount') {
    // Sin redondear: un 10.001 contra un 10.00 guardado es un cambio y se valida (y se rechaza por los decimales).
    if (a == null || b == null) return a == b
    return Number(a) === Number(b)
  }
  const norm = (v: unknown) => (v == null ? '' : String(v).trim())
  return norm(a) === norm(b)
}
