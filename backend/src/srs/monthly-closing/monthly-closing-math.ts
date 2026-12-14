/**
 * Cuentas puras del Monthly Closing y del Window Tint Closing (plans/plan-monthly-closing/PLAN.md T2/T4 y
 * plans/plan-reporte-tint/PLAN.md T2/T5). Todo en centavos enteros.
 */
import type { ClosingLineKind } from '../shared/kpi/srs-kpi-billed-lines'
import { fromCents, toCents } from '../shared/kpi/srs-kpi-cents'

export { fromCents, toCents }

/** Profit/Loss ÷ Income con un decimal; null con Income $0 (la pantalla muestra «—»). */
export function profitPct(profitCents: number, incomeCents: number): number | null {
  if (incomeCents === 0) return null
  return Math.round((profitCents / incomeCents) * 1000) / 10
}

/**
 * Importe canónico de cada dealer y período: suma de `ROUND(SUM(monto), 2)` por tipo y concepto +
 * `ROUND(SUM(tax), 2)`, como redondea el TTK Payroll Report de legacy (por dealer, quincena y columna).
 * Clave `${idDealer ?? 'none'}|${periodoDesde}` → centavos.
 */
export function canonicalPayrollCents(
  rows: { idDealer: number | null; periodoDesde: string; monto: number; tax: number }[],
): Map<string, number> {
  const amount = new Map<string, number>()
  const tax = new Map<string, number>()
  for (const r of rows) {
    const key = payrollKey(r.idDealer, r.periodoDesde)
    amount.set(key, (amount.get(key) ?? 0) + toCents(r.monto))
    tax.set(key, (tax.get(key) ?? 0) + r.tax)
  }
  for (const [key, t] of tax) amount.set(key, (amount.get(key) ?? 0) + toCents(t))
  return amount
}

export function payrollKey(idDealer: number | null, periodoDesde: string): string {
  return `${idDealer ?? 'none'}|${periodoDesde}`
}

/**
 * Filas por empleado de un dealer y período llevadas a centavos con el mayor resto (T2 de MC): cada una se
 * trunca y los centavos que faltan para el importe canónico van, de a uno, a las de mayor resto (empate: por
 * nombre). Así el detalle suma su fila al centavo.
 */
export function largestRemainderCents<T extends { amount: number; employee: string }>(
  rows: T[],
  targetCents: number,
): (T & { cents: number })[] {
  const exact = rows.map((r) => ({ r, raw: r.amount * 100 }))
  const floored = exact.map((x) => ({ ...x, cents: Math.floor(x.raw + 1e-9) }))
  let missing = targetCents - floored.reduce((a, x) => a + x.cents, 0)
  const order = [...floored].sort(
    (a, b) => b.raw - Math.floor(b.raw + 1e-9) - (a.raw - Math.floor(a.raw + 1e-9)) || a.r.employee.localeCompare(b.r.employee),
  )
  // Un residuo negativo (canónico menor que la suma truncada) saca de las de menor resto.
  if (missing < 0) order.reverse()
  for (let i = 0; missing !== 0 && order.length > 0; i = (i + 1) % order.length) {
    order[i].cents += missing > 0 ? 1 : -1
    missing += missing > 0 ? -1 : 1
  }
  return floored.map((x) => ({ ...x.r, cents: x.cents }))
}

/**
 * Lo que el Window Tint Closing busca en el nombre del servicio, del rol y de la categoría (D3, D4). El servicio
 * se compara en el código (isTintService) y en el SQL del descuento de payroll (nonTintPieceworkRows, con LIKE sin
 * distinguir mayúsculas): las dos puntas usan este mismo texto.
 */
export const TINT_SERVICE_FRAGMENT = 'tint'

/** Servicio de tint: «tint» en el nombre, sin importar mayúsculas. Decide qué entra al Window Tint Closing. */
export function isTintService(service: string): boolean {
  return service.toLowerCase().includes(TINT_SERVICE_FRAGMENT)
}

/**
 * D2 de plans/plan-window-tint-closing-tint-y-servicios: las líneas libres de una Generic con «tint» no tienen
 * tintero asignado. Mientras Auto Wax no conteste siguen contando, como hasta ahora; si contesta que no, va false.
 */
export const TINT_GENERIC_FREE_COUNTS = true

/**
 * Regla única de qué línea del Closing entra al Window Tint Closing (reunión con Juan 18/11, tema 6 y D10): solo
 * los servicios que dicen «tint». Las WO (facturadas o no) ya vienen acotadas a las asignadas a un tintero
 * (incomeLinesForRange con assignedTo); de ellas entran solo los servicios con «tint». Las libres de una Generic,
 * solo con «tint» (D2). Nunca TTK ni las ponchadas de una Generic.
 */
export function isTintClosingLine(line: { kind: ClosingLineKind; service: string }): boolean {
  if (line.kind === 'wo' || line.kind === 'woUnbilled') return isTintService(line.service)
  return TINT_GENERIC_FREE_COUNTS && line.kind === 'genericFree' && isTintService(line.service)
}

/** Lo que el Window Tint Closing busca en el nombre del rol (D14: tintero = rol con «tint»). */
export const TINT_ROLE_FRAGMENT = 'tint'
export const TINT_EXPENSE_CATEGORY = 'window tint film'

/** Lo que hizo un tintero en un servicio (plans/plan-wtc-by-service-tinteros §5.1). null = «Without tinter». */
export interface ByServiceTinter {
  idUsuario: number | null
  vehicles: number
  cents: number
}

export interface ByServiceRow {
  dealerId: number
  department: string
  service: string
  /** Suma de la Qty de ese servicio. */
  vehicles: number
  cents: number
  /** El servicio tiene «tint» en el nombre. En el Window Tint Closing siempre es true (isTintClosingLine). */
  tint: boolean
  /**
   * Window Tint Closing: los tinteros del servicio (de las líneas que traen `tinterId`), de mayor a menor monto y
   * «Without tinter» (null) al final; suman la fila al centavo y en vehículos. Vacío si ninguna línea lo trae.
   */
  tinters: ByServiceTinter[]
}

/** Una línea del Closing como la agrupa By service. `tinterId` solo en el Window Tint Closing (null = sin tintero). */
export interface ByServiceLine {
  dealerId: number
  department: string
  service: string
  qty: number
  cents: number
  tinterId?: number | null
}

/**
 * Orden de los tinteros de un servicio (§5.2 del plan): monto de mayor a menor; a igual monto, por nombre;
 * «Without tinter» (null) al final.
 */
export function sortTinters<T extends { idUsuario: number | null; cents: number }>(
  tinters: readonly T[],
  nameOf: (idUsuario: number) => string = () => '',
): T[] {
  return [...tinters].sort((a, b) => {
    if (a.idUsuario === null || b.idUsuario === null) return (a.idUsuario === null ? 1 : 0) - (b.idUsuario === null ? 1 : 0)
    return b.cents - a.cents || nameOf(a.idUsuario).localeCompare(nameOf(b.idUsuario)) || a.idUsuario - b.idUsuario
  })
}

/**
 * By service: una fila por dealer, departamento y servicio, con vehículos y monto, ordenada por departamento y
 * servicio. La misma función arma la solapa del Excel y la pestaña del modal, así no pueden dar distinto. Las líneas
 * con `tinterId` suman además, por fila, lo de cada tintero (las filas, su orden, vehicles y cents no cambian).
 */
export function groupByService<L extends ByServiceLine>(lines: readonly L[]): ByServiceRow[] {
  const map = new Map<string, ByServiceRow & { byTinter: Map<number | null, ByServiceTinter> }>()
  for (const l of lines) {
    const key = `${l.dealerId}|${l.department}|${l.service}`
    const row = map.get(key) ?? {
      dealerId: l.dealerId,
      department: l.department,
      service: l.service,
      vehicles: 0,
      cents: 0,
      tint: isTintService(l.service),
      tinters: [],
      byTinter: new Map<number | null, ByServiceTinter>(),
    }
    row.vehicles += l.qty
    row.cents += l.cents
    if (l.tinterId !== undefined) {
      const t = row.byTinter.get(l.tinterId) ?? { idUsuario: l.tinterId, vehicles: 0, cents: 0 }
      t.vehicles += l.qty
      t.cents += l.cents
      row.byTinter.set(l.tinterId, t)
    }
    map.set(key, row)
  }
  return [...map.values()]
    .map(({ byTinter, ...row }) => ({ ...row, tinters: sortTinters([...byTinter.values()]) }))
    .sort(
      (a, b) => a.dealerId - b.dealerId || a.department.localeCompare(b.department) || a.service.localeCompare(b.service),
    )
}

/**
 * Nombres de las dos filas de Monthly Closing › By service que no son servicios (D4 de plans/plan-wtc-by-service-
 * tinteros): las facturas TTK y las ponchadas de las Generic, una fila cada una, sin vehículos. En inglés también en
 * ES, como «Without dealer»: los lleva el Excel y la pantalla los muestra tal cual.
 */
export const BY_SERVICE_TTK_ROW = { department: 'TTK', service: 'TTK invoices' } as const
export const BY_SERVICE_GENERIC_PUNCH_ROW = { department: 'Generic', service: 'Generic invoice punches' } as const

/**
 * De qué sale una fila de By service: servicios de WO, una descripción de las líneas libres de las Generic, las
 * facturas TTK o las ponchadas de las Generic. Distingue dos filas con el mismo Department y Service (p. ej. un
 * departamento llamado «Generic»); la pantalla lo usa en la clave de la fila.
 */
export type ClosingByServiceKind = 'service' | 'generic' | 'ttk' | 'genericPunch'

/** Una fila de By service de los dos cierres: `vehicles` null = «—» (D4, D5b). */
export interface ClosingByServiceRow extends Omit<ByServiceRow, 'vehicles'> {
  kind: ClosingByServiceKind
  vehicles: number | null
}

/**
 * By service de los dos cierres (§5.5 del plan), por dealer: las filas de los servicios de WO (`wo`, `woUnbilled`) y
 * de las líneas libres de las Generic (`genericFree`), ordenadas por Department y Service; después una fila «TTK · TTK
 * invoices» con todo lo `ttk` y al final «Generic · Generic invoice punches» con todo lo `genericPunch`. Sin líneas de
 * un tipo, sin su fila. Las filas suman las líneas al centavo.
 *  - Monthly Closing: los servicios de WO y las Generic se agrupan por separado (una WO y una Generic con el mismo
 *    nombre son dos filas); Vehicles = la Qty en los servicios de WO y null en las Generic (D5b) y en las dos de D4.
 *  - Window Tint Closing: no hay `ttk` ni `genericPunch` (isTintClosingLine) y las Generic conservan su Qty, agrupadas
 *    con groupByService como hoy: da lo mismo que groupByService.
 * El orden es el de la solapa y el de la hoja del Excel.
 */
export function groupClosingByService<L extends ByServiceLine & { kind: ClosingLineKind }>(
  lines: readonly L[],
  scope: 'all' | 'tint',
): ClosingByServiceRow[] {
  const isWo = (l: L) => l.kind === 'wo' || l.kind === 'woUnbilled'
  const services: ClosingByServiceRow[] =
    scope === 'tint'
      ? groupByService(lines.filter((l) => l.kind !== 'ttk' && l.kind !== 'genericPunch')).map((r) => ({
          ...r,
          kind: 'service' as const,
        }))
      : [
          ...groupByService(lines.filter(isWo)).map((r) => ({ ...r, kind: 'service' as const })),
          ...groupByService(lines.filter((l) => l.kind === 'genericFree')).map((r) => ({
            ...r,
            kind: 'generic' as const,
            vehicles: null,
          })),
        ].sort(
          (a, b) =>
            a.dealerId - b.dealerId ||
            a.department.localeCompare(b.department) ||
            a.service.localeCompare(b.service) ||
            (a.kind === b.kind ? 0 : a.kind === 'service' ? -1 : 1),
        )
  const extra = (kind: 'ttk' | 'genericPunch', name: { department: string; service: string }) => {
    const byDealer = new Map<number, ClosingByServiceRow>()
    for (const l of lines) {
      if (l.kind !== kind) continue
      const row = byDealer.get(l.dealerId) ?? {
        dealerId: l.dealerId,
        kind,
        department: name.department,
        service: name.service,
        vehicles: null,
        cents: 0,
        tint: false,
        tinters: [],
      }
      row.cents += l.cents
      byDealer.set(l.dealerId, row)
    }
    return byDealer
  }
  const ttk = extra('ttk', BY_SERVICE_TTK_ROW)
  const punches = extra('genericPunch', BY_SERVICE_GENERIC_PUNCH_ROW)
  const dealers = [...new Set([...services.map((r) => r.dealerId), ...ttk.keys(), ...punches.keys()])].sort((a, b) => a - b)
  const out: ClosingByServiceRow[] = []
  for (const id of dealers) {
    for (const r of services) if (r.dealerId === id) out.push(r)
    const t = ttk.get(id)
    if (t) out.push(t)
    const p = punches.get(id)
    if (p) out.push(p)
  }
  return out
}

/**
 * «By pay period» con varias quincenas (plans/plan-monthly-closing-quincena, CODE-review G1): una línea libre de una
 * Generic que cruza dos quincenas sale una vez por quincena, con su importe prorrateado a cada una pero con su Qty
 * entera en las dos. Para que Vehicles, By service y el Excel no la cuenten dos veces, la Qty queda solo en la primera
 * quincena donde aparece; el importe de cada una no cambia. Las demás líneas (WO por fecha de alta) no se repiten. La
 * identidad es la línea (dealer, invoice, fechas, descripción) y su orden entre las iguales de la misma quincena.
 */
export function genericQtyOnceAcrossRanges<
  L extends { kind: ClosingLineKind; dealerId: number; nro: string; dateFrom: string; dateTo: string; service: string; qty: number },
>(perRange: readonly (readonly L[])[]): L[] {
  if (perRange.length < 2) return perRange.flat()
  const seen = new Set<string>()
  const out: L[] = []
  for (const lines of perRange) {
    const nth = new Map<string, number>()
    const firstHere: string[] = []
    for (const l of lines) {
      if (l.kind !== 'genericFree') {
        out.push(l)
        continue
      }
      const base = `${l.dealerId}|${l.nro}|${l.dateFrom}|${l.dateTo}|${l.service}`
      const i = nth.get(base) ?? 0
      nth.set(base, i + 1)
      const key = `${base}|${i}`
      if (seen.has(key)) {
        out.push({ ...l, qty: 0 })
      } else {
        firstHere.push(key)
        out.push(l)
      }
    }
    for (const k of firstHere) seen.add(k)
  }
  return out
}
