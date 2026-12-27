import { DifferenceKind, InvoiceDifference } from '../dto/invoice-reactivation.dto'

/**
 * Qué cambió en una invoice desde que se eliminó (plans/plan-reactivar-invoice, §1.4). Funciones puras: reciben cómo estaba
 * (la foto, `INVOICE_STATEMENT_DELETED*`) y cómo está hoy, las dos con la misma forma, y devuelven las diferencias. Se
 * compara el valor normalizado («1» = «1.00», vacío = nulo), así un formato distinto no sale como cambio.
 */

/** De qué WO o de qué ponchada es una diferencia: con eso se busca quién la editó. */
export type DifferenceSource = { wo: number } | { punch: number }

/** Una diferencia, todavía sin quién ni cuándo. Las de la invoice misma no llevan `source`. */
export type FoundDifference = Omit<InvoiceDifference, 'edited'> & { source?: DifferenceSource }

export type InvoiceHeaderState = {
  po: string | null
  ro: string | null
  /** `YYYY-MM-DD`. */
  dateFrom: string | null
  dateTo: string | null
  note: string | null
  headerNote: string | null
  tax: number | null
  discount: number | null
  /** 2 = monto; cualquier otro, porcentaje. */
  discountType: number | null
  discountDetail: string | null
  subtotal: number | null
  total: number | null
}

export type WoServiceState = { idService: number; name: string; price: number; qty: number | null }

export type WoState = {
  idInvoice: number
  wo: string
  active: boolean
  ro: string | null
  po: string | null
  stock: string | null
  vin: string | null
  department: string | null
  /** Todos los servicios de la WO, también los que esta invoice no factura. */
  services: WoServiceState[]
}

export type PunchState = {
  idEmployeeWork: number
  employee: string
  active: boolean
  /** `YYYY-MM-DD HH:MM:SS`. */
  punchIn: string | null
  punchOut: string | null
  breakStart: string | null
  breakEnd: string | null
  onlyTimecard: boolean
  /** El importe guardado en la línea de la invoice. */
  saved: number | null
  /** Horas × tarifa; `null` = falta la tarifa. */
  amount: number | null
}

export type FreeLineState = { description: string; qty: number | null; amount: number | null }

export type InvoiceState = {
  header: InvoiceHeaderState
  workOrders: WoState[]
  /** Los servicios de WO que la invoice tiene como línea. */
  invoiced: Array<{ idInvoice: number; idService: number }>
  punches: PunchState[]
  freeLines: FreeLineState[]
}

// ------------------------------------------------------------------ formato

const text = (v: string | null | undefined): string | null => {
  const s = (v ?? '').trim()
  return s === '' ? null : s
}

const cents = (v: number | null): number | null => (v == null ? null : Math.round(v * 100))

export function money(v: number | null): string | null {
  if (v == null) return null
  const abs = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  return cents(v)! < 0 ? `-$${abs}` : `$${abs}`
}

/** `2026-11-08…` → `11/08/2026`. */
export function usDate(v: string | null): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? '')
  return m ? `${m[2]}/${m[3]}/${m[1]}` : null
}

/** `2026-11-08 16:30:00` → `04:30:00 PM`. */
export function usTime(v: string | null): string | null {
  const m = /[ T](\d{2}):(\d{2}):(\d{2})/.exec(v ?? '')
  if (!m) return null
  const h = Number(m[1])
  return `${String(h % 12 || 12).padStart(2, '0')}:${m[2]}:${m[3]} ${h < 12 ? 'AM' : 'PM'}`
}

const qtyText = (v: number | null): string => (v ?? 1).toFixed(2)
const range = (from: string | null, to: string | null): string | null =>
  from == null && to == null ? null : `${from ?? '—'} – ${to ?? '—'}`

function discountText(h: InvoiceHeaderState): string | null {
  if (!h.discount) return null
  const value = h.discountType === 2 ? money(h.discount)! : `${h.discount.toFixed(2)}%`
  const detail = text(h.discountDetail)
  return detail ? `${value} · ${detail}` : value
}

// ------------------------------------------------------------------ por parte

class Differences {
  readonly list: FoundDifference[] = []

  add(item: string, change: DifferenceKind, before: string | null, now: string | null, source?: DifferenceSource): void {
    this.list.push({ item, change, before, now, ...(source ? { source } : {}) })
  }

  /** Agrega solo si los dos textos, ya normalizados, son distintos. */
  compare(item: string, change: DifferenceKind, before: string | null, now: string | null, source?: DifferenceSource): void {
    const a = text(before)
    const b = text(now)
    if (a !== b) this.add(item, change, a, b, source)
  }
}

function diffHeader(out: Differences, invoice: string, before: InvoiceHeaderState, now: InvoiceHeaderState): void {
  out.compare(invoice, 'PO', before.po, now.po)
  out.compare(invoice, 'RO', before.ro, now.ro)
  out.compare(
    invoice,
    'DATES',
    range(usDate(before.dateFrom), usDate(before.dateTo)),
    range(usDate(now.dateFrom), usDate(now.dateTo)),
  )
  out.compare(invoice, 'NOTE', before.note, now.note)
  out.compare(invoice, 'HEADER', before.headerNote, now.headerNote)
  const tax = (v: number | null) => (v ? `${v.toFixed(3)}%` : null)
  out.compare(invoice, 'TAX', tax(before.tax), tax(now.tax))
  out.compare(invoice, 'DISCOUNT', discountText(before), discountText(now))
}

/** Los servicios de una WO por id. Un servicio repetido en la WO se compara uno a uno, en orden de precio. */
function byService(services: WoServiceState[]): Map<number, WoServiceState[]> {
  const map = new Map<number, WoServiceState[]>()
  for (const s of services) map.set(s.idService, [...(map.get(s.idService) ?? []), s])
  for (const list of map.values()) list.sort((a, b) => a.price - b.price || (a.qty ?? 1) - (b.qty ?? 1))
  return map
}

function diffServices(out: Differences, before: WoState, now: WoState): void {
  const source = { wo: now.idInvoice }
  const old = byService(before.services)
  const current = byService(now.services)
  for (const id of new Set([...old.keys(), ...current.keys()])) {
    const a = old.get(id) ?? []
    const b = current.get(id) ?? []
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const item = `${now.wo} · ${(b[i] ?? a[i]).name}`
      if (!b[i]) out.add(item, 'SERVICE_REMOVED', money(a[i].price), null, source)
      else if (!a[i]) out.add(item, 'SERVICE_ADDED', null, money(b[i].price), source)
      else {
        if (cents(a[i].price) !== cents(b[i].price)) out.add(item, 'PRICE', money(a[i].price), money(b[i].price), source)
        out.compare(item, 'QTY', qtyText(a[i].qty), qtyText(b[i].qty), source)
      }
    }
  }
}

function diffWorkOrders(out: Differences, before: InvoiceState, now: InvoiceState): void {
  const current = new Map(now.workOrders.map((w) => [w.idInvoice, w]))
  const onInvoice = new Set(now.invoiced.map((l) => `${l.idInvoice}:${l.idService}`))
  for (const old of before.workOrders) {
    const wo = current.get(old.idInvoice)
    const source = { wo: old.idInvoice }
    if (!wo || (old.active && !wo.active)) {
      out.add(old.wo, 'WO_DELETED', null, null, source)
      continue
    }
    out.compare(wo.wo, 'RO', old.ro, wo.ro, source)
    out.compare(wo.wo, 'PO', old.po, wo.po, source)
    out.compare(wo.wo, 'STOCK', old.stock, wo.stock, source)
    out.compare(wo.wo, 'VIN', old.vin, wo.vin, source)
    out.compare(wo.wo, 'DEPARTMENT', old.department, wo.department, source)
    diffServices(out, old, wo)
    // Una línea que legacy sacó de la eliminada. Si además el servicio ya no está en la WO, eso ya salió arriba.
    for (const line of before.invoiced.filter((l) => l.idInvoice === old.idInvoice)) {
      const inWo = wo.services.some((s) => s.idService === line.idService)
      const service = old.services.find((s) => s.idService === line.idService)
      if (inWo && service && !onInvoice.has(`${line.idInvoice}:${line.idService}`)) {
        out.add(`${wo.wo} · ${service.name}`, 'NOT_ON_INVOICE', money(service.price), null)
      }
    }
  }
  const known = new Set(before.invoiced.map((l) => `${l.idInvoice}:${l.idService}`))
  for (const line of now.invoiced) {
    if (known.has(`${line.idInvoice}:${line.idService}`)) continue
    const wo = current.get(line.idInvoice)
    const service = wo?.services.find((s) => s.idService === line.idService)
    if (wo && service) out.add(`${wo.wo} · ${service.name}`, 'LINE_ADDED', null, money(service.price))
  }
}

export const punchItem = (p: Pick<PunchState, 'employee' | 'punchIn'>): string =>
  [p.employee, usDate(p.punchIn)].filter(Boolean).join(' · ')

/** Un horario: solo la hora; si cambió el día, con la fecha. */
function comparePunchTime(
  out: Differences,
  item: string,
  change: DifferenceKind,
  a: string | null,
  b: string | null,
  source: DifferenceSource,
): void {
  if (a === b) return
  const sameDay = a == null || b == null || a.slice(0, 10) === b.slice(0, 10)
  const show = (v: string | null) => (v == null ? null : sameDay ? usTime(v) : `${usDate(v)} ${usTime(v)}`)
  out.add(item, change, show(a), show(b), source)
}

type PunchTimes = Pick<PunchState, 'punchIn' | 'punchOut' | 'breakStart' | 'breakEnd'>

/** Los segundos trabajados, sin el break; `null` = ponchada sin cerrar. */
function workedSeconds(p: PunchTimes): number | null {
  const seconds = (from: string | null, to: string | null) =>
    from == null || to == null ? null : (Date.parse(`${to.replace(' ', 'T')}Z`) - Date.parse(`${from.replace(' ', 'T')}Z`)) / 1000
  const total = seconds(p.punchIn, p.punchOut)
  return total == null ? null : total - (seconds(p.breakStart, p.breakEnd) ?? 0)
}

/** Si le cambiaron las horas trabajadas. Correr la entrada y la salida lo mismo no las cambia. */
export const hoursCorrected = (before: PunchTimes, now: PunchTimes): boolean => workedSeconds(before) !== workedSeconds(now)

/** Los horarios de una ponchada, con segundos. Lo usan la foto y el registro de correcciones de las TTK viejas. */
export function diffPunchTimes(
  item: string,
  idEmployeeWork: number,
  before: Pick<PunchState, 'punchIn' | 'punchOut' | 'breakStart' | 'breakEnd'>,
  now: Pick<PunchState, 'punchIn' | 'punchOut' | 'breakStart' | 'breakEnd'>,
): FoundDifference[] {
  const out = new Differences()
  const source = { punch: idEmployeeWork }
  comparePunchTime(out, item, 'PUNCH_IN', before.punchIn, now.punchIn, source)
  comparePunchTime(out, item, 'PUNCH_OUT', before.punchOut, now.punchOut, source)
  if (before.breakStart !== now.breakStart || before.breakEnd !== now.breakEnd) {
    out.add(
      item,
      'BREAK',
      range(usTime(before.breakStart), usTime(before.breakEnd)),
      range(usTime(now.breakStart), usTime(now.breakEnd)),
      source,
    )
  }
  return out.list
}

function diffPunches(out: Differences, before: InvoiceState, now: InvoiceState): void {
  const current = new Map(now.punches.map((p) => [p.idEmployeeWork, p]))
  for (const old of before.punches) {
    const item = punchItem(old)
    const source = { punch: old.idEmployeeWork }
    const punch = current.get(old.idEmployeeWork)
    if (!punch) {
      out.add(item, 'NOT_ON_INVOICE', money(old.saved), null)
      continue
    }
    if (old.active && !punch.active) {
      out.add(item, 'PUNCH_DELETED', money(old.saved), null, source)
      continue
    }
    out.list.push(...diffPunchTimes(item, old.idEmployeeWork, old, punch))
    if (cents(old.saved) !== cents(punch.saved)) out.add(item, 'AMOUNT', money(old.saved), money(punch.saved), source)
    else if (!punch.onlyTimecard && cents(old.amount) !== cents(punch.amount)) {
      out.add(item, 'AMOUNT', money(old.amount), money(punch.amount), source)
    }
  }
  const known = new Set(before.punches.map((p) => p.idEmployeeWork))
  for (const punch of now.punches) {
    if (!known.has(punch.idEmployeeWork)) out.add(punchItem(punch), 'LINE_ADDED', null, money(punch.saved))
  }
}

const lineTotal = (l: FreeLineState): number | null => (l.amount == null ? null : l.amount * (l.qty ?? 1))

/**
 * Las líneas escritas a mano, por contenido: el editor de legacy las borra y las vuelve a insertar con otro id. Primero se
 * emparejan las idénticas; las que quedan, por descripción; el resto se agregó o se quitó.
 */
export function diffFreeLines(before: FreeLineState[], now: FreeLineState[]): FoundDifference[] {
  const out = new Differences()
  const desc = (l: FreeLineState) => (text(l.description) ?? '').replace(/\s+/g, ' ')
  const key = (l: FreeLineState) => JSON.stringify([desc(l), qtyText(l.qty), cents(l.amount)])
  const rest = [...now]
  const take = (match: (l: FreeLineState) => boolean): FreeLineState | null => {
    const i = rest.findIndex(match)
    return i < 0 ? null : rest.splice(i, 1)[0]
  }
  const changed = before.filter((old) => !take((l) => key(l) === key(old)))
  for (const old of changed) {
    const line = take((l) => desc(l) === desc(old))
    const item = desc(old) || '—'
    if (!line) {
      out.add(item, 'LINE_REMOVED', money(lineTotal(old)), null)
      continue
    }
    out.compare(item, 'QTY', qtyText(old.qty), qtyText(line.qty))
    out.compare(item, 'AMOUNT', money(old.amount), money(line.amount))
  }
  for (const line of rest) out.add(desc(line) || '—', 'LINE_ADDED', null, money(lineTotal(line)))
  return out.list
}

/**
 * Todas las diferencias. Sin ninguna, lista vacía: el cuadro no avisa nada. Con alguna, cierra con el total de antes y el de
 * ahora, aunque sean iguales; el subtotal va si cambió y el total no lo dice solo (hay tax o descuento).
 */
export function diffInvoice(fullNro: string, before: InvoiceState, now: InvoiceState): FoundDifference[] {
  const out = new Differences()
  diffHeader(out, fullNro, before.header, now.header)
  diffWorkOrders(out, before, now)
  diffPunches(out, before, now)
  out.list.push(...diffFreeLines(before.freeLines, now.freeLines))
  const [a, b] = [before.header, now.header]
  if (cents(a.subtotal) !== cents(a.total) || cents(b.subtotal) !== cents(b.total)) {
    out.compare(fullNro, 'SUBTOTAL', money(a.subtotal), money(b.subtotal))
  }
  if (out.list.length || cents(a.total) !== cents(b.total)) out.add(fullNro, 'TOTAL', money(a.total), money(b.total))
  return out.list
}

// ------------------------------------------------------------------ Generic viejas, sin foto

/** El registro que legacy y PRO guardan en cada alta y edición de una Generic (`buildGenericInvoiceLogSnapshot`, PHP). */
export type GenericLogSnapshot = {
  dateFrom?: string | null
  dateTo?: string | null
  invoiceNote?: string | null
  headerNote?: string | null
  tax?: number | string | null
  discountAmount?: number | string | null
  items?: Array<{ type?: string; description?: string | null; unitAmount?: number | string; qty?: number | string | null }>
}

/**
 * Compara lo que ese registro trae. PO y RO no están, pero cada cambio deja su línea en el Log: salen solo si se tocaron después
 * de eliminarla (`editedAfter`), con el valor de antes desconocido («—»). El descuento se guarda sin dejar registro y puede ser de antes
 * de eliminarla: si no es el del registro, el de antes también es desconocido. La cantidad 0 es «sin cantidad» y vale como una unidad.
 */
export function diffFromGenericLog(
  fullNro: string,
  log: GenericLogSnapshot,
  now: InvoiceState,
  discountNow: number,
  editedAfter: { po: boolean; ro: boolean },
): FoundDifference[] {
  const out = new Differences()
  const n = (v: number | string | null | undefined) => (v == null || v === '' ? null : Number(v))
  const h = now.header
  if (editedAfter.po) out.add(fullNro, 'PO', null, text(h.po))
  if (editedAfter.ro) out.add(fullNro, 'RO', null, text(h.ro))
  diffHeader(
    out,
    fullNro,
    {
      ...h,
      dateFrom: log.dateFrom ?? null,
      dateTo: log.dateTo ?? null,
      note: log.invoiceNote ?? null,
      headerNote: log.headerNote ?? null,
      // El registro guarda el tax con dos decimales: se compara con esos.
      tax: Math.abs((n(log.tax) ?? 0) - (h.tax ?? 0)) < 0.0051 ? h.tax : n(log.tax),
    },
    h,
  )
  if (cents(n(log.discountAmount) ?? 0) !== cents(discountNow)) out.add(fullNro, 'DISCOUNT', null, money(discountNow))
  const lines = (log.items ?? [])
    .filter((i) => i.type !== 'ttk')
    .map((i) => ({ description: i.description ?? '', qty: n(i.qty) || null, amount: n(i.unitAmount) }))
  out.list.push(...diffFreeLines(lines, now.freeLines))
  return out.list
}
