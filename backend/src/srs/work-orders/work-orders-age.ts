/**
 * Los tiempos del historial de una WO («AGE» y «TOTAL AGE»; plans/plan-wo-v0-e1-lista, D-H y §16 M4), calculados en el
 * servidor sobre **textos de la base** (`YYYY-MM-DD HH:mm:ss`), sin pasar por la zona del proceso.
 *
 * PAREJA en legacy: `GeneralUtils::parseDateDiff` (`public/php/utils/GeneralUtils.php:630-653`, `date_diff` de PHP con
 * años, meses, días, horas y minutos) y `parseDiffDate2Screen` (`public/js/app.commons.js:1226-1244`), que arma el texto.
 * La resta por calendario copia la de PHP (probada contra `date_diff` del contenedor en `work-orders-age.spec.ts`): cuando
 * los días quedan en negativo se piden prestados los días del mes anterior al de la fecha final, hacia atrás.
 */

export interface WoAge {
  years: number
  months: number
  days: number
  hours: number
  minutes: number
  /** Como lo escribe legacy: `1Y 2M 3D 4H 5M`; solo minutos, `5 Minutes` / `1 Minute`; todo en cero, `Now`. */
  label: string
}

const DB_DATETIME = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/

type Parts = { y: number; m: number; d: number; h: number; i: number; s: number }

function parts(value: string | null | undefined): Parts | null {
  const m = DB_DATETIME.exec(String(value ?? ''))
  if (!m) return null
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]), h: Number(m[4] ?? 0), i: Number(m[5] ?? 0), s: Number(m[6] ?? 0) }
}

const key = (p: Parts) => Date.UTC(p.y, p.m - 1, p.d, p.h, p.i, p.s)
/** Días del mes `month` (1 a 12; se acomoda si se pasa) del año `year`. */
const daysInMonth = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()

/** `parseDiffDate2Screen`: el texto de una diferencia. */
export function woAgeLabel(age: Pick<WoAge, 'years' | 'months' | 'days' | 'hours' | 'minutes'>): string {
  let out = age.years > 0 ? `${age.years}Y` : ''
  const add = (value: number, letter: string) => {
    if (value > 0) out += `${out === '' ? '' : ' '}${value}${letter}`
  }
  add(age.months, 'M')
  add(age.days, 'D')
  add(age.hours, 'H')
  if (age.minutes > 0) out += out === '' ? `${age.minutes}${age.minutes > 1 ? ' Minutes' : ' Minute'}` : ` ${age.minutes}M`
  return out === '' ? 'Now' : out
}

/**
 * La diferencia entre dos fechas de la base, como `date_diff` de PHP (siempre positiva, sin importar el orden). `null` si
 * alguna de las dos no es una fecha.
 */
export function woAgeBetween(from: string | null | undefined, to: string | null | undefined): WoAge | null {
  const one = parts(from)
  const two = parts(to)
  if (!one || !two) return null
  const [a, b] = key(one) <= key(two) ? [one, two] : [two, one]

  let years = b.y - a.y
  let months = b.m - a.m
  let days = b.d - a.d
  let hours = b.h - a.h
  let minutes = b.i - a.i
  if (b.s - a.s < 0) minutes -= 1
  if (minutes < 0) {
    minutes += 60
    hours -= 1
  }
  if (hours < 0) {
    hours += 24
    days -= 1
  }
  // Los días se piden prestados al mes anterior al de la fecha final, y si no alcanza, al anterior a ese.
  let year = b.y
  let month = b.m
  while (days < 0) {
    month -= 1
    if (month < 1) {
      month = 12
      year -= 1
    }
    days += daysInMonth(year, month)
    months -= 1
  }
  while (months < 0) {
    months += 12
    years -= 1
  }
  const age = { years, months, days, hours, minutes }
  return { ...age, label: woAgeLabel(age) }
}
