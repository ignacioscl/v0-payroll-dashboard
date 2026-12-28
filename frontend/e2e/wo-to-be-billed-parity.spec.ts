/**
 * Certificación de paridad entre los dos motores de «generar» (plans/plan-wo-to-be-billed-v0, T11): para cada caso de
 * una tabla fija, genera en **PRO**, lo elimina como «Delete invoice» de Invoices (las WO vuelven a quedar pendientes),
 * genera lo mismo en **legacy** y compara lo que cada uno dejó en la base (pedido de Ignacio del 25/11/2026). Fuera del gate:
 * corre contra http://srs.com y http://pro.srs.com locales y la copia local de la base, con el usuario de
 * `.env.e2e.local` (Admin Company de Auto Wax). Solo en el proyecto `desktop`: no mira pantalla.
 *
 * - Legacy: el mismo pedido que manda la solapa Work Order to be Billed al confirmar (`doGenerateInv`,
 *   `public/modulos/billing/js/app.binvoice_main.js:1266-1290`) a `api.billing.php` (`tipo=updatecreate`), con la sesión
 *   de legacy del navegador.
 * - PRO: `POST /api/srs-kpis/billing/wo-to-be-billed/generate`, el que manda la pantalla.
 * - Al terminar cada caso, todo lo creado (también lo que PRO dio de baja) se borra de la base, con sus líneas,
 *   servicios elegidos y log: la copia queda como estaba.
 * - Status: legacy lo respeta al generar (`InvoiceStatementHelperService::generateInv`, con la regla de Completed solo).
 *   Approved, WO #, Stock, Price, RO# y PO# no: PRO factura lo que la lista muestra (§3 del plan), así que no entran.
 *
 * Se compara: cantidad de invoices; por invoice, tipo, department, servicio, fechas, autor y servicios elegidos; el
 * conjunto de (WO, servicio); y el total. Los casos usan solo filtros que legacy respeta al generar y no tocan D9 (tope
 * de 100 servicios) ni D10 (legacy crea una invoice vacía si lo único pendiente de un servicio vale cero y no se incluye
 * el cero: por eso «by Services» sin servicio va con «Include Zero Value», porque Lot Wash solo tiene líneas en $0).
 *
 * El resultado, caso por caso, queda en `test-results/wo-to-be-billed-parity.md` y se copia a AVANCE.md del plan.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, LEGACY, legacyLogin, login } from './helpers'
import { NO_MARK, addDays, clearPending, deletedSnapshotsSql, exec, ids, lastWorkDay, mustHave, pendingMark, query, requireLocalDb, scalar, sqlText } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const PROVIDER = 79
/** Los rangos se eligen al empezar (`setRanges`): los últimos cinco días con trabajo de la copia, que todavía no se facturaron. */
/** Dealer con muchas WO pendientes en el rango (todas Completed). */
const D408 = { id: 408, from: '', to: '' }
/** Dealer con WO In Transit y Completed pendientes: para los casos de Status. */
const D169 = { id: 169, from: '', to: '' }
/** Dealer con más de 100 servicios en su catálogo: un solo día. */
const D613 = { id: 613, from: '', to: '' }
function setRanges() {
  const to = lastWorkDay(PROVIDER)
  for (const d of [D408, D169]) Object.assign(d, { from: addDays(to, -4), to })
  Object.assign(D613, { from: to, to })
}
const DEP_845 = 845
const DEP_846 = 846
const PDI = 11339
const FULL_DETAIL = 11340
const FULL_DETAIL_SERVICE = 11345
const IN_TRANSIT = 15
const COMPLETED = 7

type Dealer = { id: number; from: string; to: string }
type Case = {
  name: string
  dealer: Dealer
  invoiceType: 2 | 3 | 4
  department?: number
  services?: number[]
  includeZero: boolean
  /** Índices de las WO que se tildan, entre las pendientes (por id) que el caso puede facturar. */
  ticked?: number[]
  status?: number[]
}

const CASES: Case[] = [
  { name: '2 by Services, con servicio (PDI)', dealer: D408, invoiceType: 2, department: DEP_845, services: [PDI], includeZero: false },
  { name: '2 by Services, con servicio (PDI), con Include Zero Value', dealer: D408, invoiceType: 2, department: DEP_845, services: [PDI], includeZero: true },
  { name: '2 by Services, sin servicio, con Include Zero Value', dealer: D408, invoiceType: 2, includeZero: true },
  { name: '2 by Services, sin servicio, con dos WO tildadas', dealer: D408, invoiceType: 2, includeZero: true, ticked: [1, 3] },
  { name: '3 Multi-Services, sin servicio', dealer: D408, invoiceType: 3, includeZero: false },
  { name: '3 Multi-Services, sin servicio, con Include Zero Value', dealer: D408, invoiceType: 3, includeZero: true },
  { name: '3 Multi-Services, con servicio (Full Detail (Service))', dealer: D408, invoiceType: 3, department: DEP_846, services: [FULL_DETAIL_SERVICE], includeZero: false },
  { name: '3 Multi-Services con tres WO tildadas', dealer: D408, invoiceType: 3, includeZero: false, ticked: [0, 2, 4] },
  { name: '4 Selected Services (Full Detail y Full Detail (Service))', dealer: D408, invoiceType: 4, services: [FULL_DETAIL, FULL_DETAIL_SERVICE], includeZero: false },
  { name: '4 Selected Services, un servicio (PDI), con Include Zero Value', dealer: D408, invoiceType: 4, services: [PDI], includeZero: true },
  { name: '4 Selected Services con dos WO tildadas', dealer: D408, invoiceType: 4, services: [FULL_DETAIL, FULL_DETAIL_SERVICE, PDI], includeZero: false, ticked: [0, 1] },
  { name: 'Status In Transit, 3 Multi-Services', dealer: D169, invoiceType: 3, includeZero: true, status: [IN_TRANSIT] },
  { name: 'Status Completed solo (fecha de paso a Completed), 3 Multi-Services', dealer: D169, invoiceType: 3, includeZero: true, status: [COMPLETED] },
  { name: 'Status In Transit y Completed, 2 by Services sin servicio', dealer: D169, invoiceType: 2, includeZero: true, status: [IN_TRANSIT, COMPLETED] },
  { name: 'Otro dealer, 3 Multi-Services, sin servicio', dealer: D169, invoiceType: 3, includeZero: false },
]

/** Las WO del dealer con algo pendiente en el rango (las que puede tocar la prueba). */
function pendingWos(d: Dealer): number[] {
  return query(
    `SELECT DISTINCT i.id FROM INVOICE i JOIN DEPARTMENT dp ON dp.id = i.id_department
      WHERE i.id_dealer_provider = ${PROVIDER} AND dp.id_dealer = ${d.id} AND i.estado = 1 AND i.wo_imported = 0
        AND i.fecha_alta >= '${d.from}' AND i.fecha_alta <= DATE_ADD('${d.to}', INTERVAL 1 DAY) AND WO_IS_FULL_INVOICED(i.id) = 0
      ORDER BY i.id;`,
    ['id'],
  ).map((r) => Number(r.id))
}

/** Las pendientes que factura un caso: con alguno de sus servicios y, sin «Include Zero Value», con precio. */
function billableWos(c: Case): number[] {
  const wos = before.get(c.dealer.id)!
  return query(
    `SELECT DISTINCT id_invoice FROM INVOICE_SERVICE_REL WHERE id_invoice IN (${ids(wos)})
        ${c.includeZero ? '' : 'AND price > 0'} ${c.services ? `AND id_service_invoice IN (${ids(c.services)})` : ''} ORDER BY id_invoice;`,
    ['id'],
  ).map((r) => Number(r.id))
}

let maxStatement = NO_MARK
let pending = NO_MARK
const before = new Map<number, number[]>()

/** Las invoices activas que creó esta corrida para el dealer. */
function createdActive(d: Dealer): number[] {
  return query(
    `SELECT id FROM INVOICE_STATEMENT WHERE id > ${maxStatement} AND id_dealer = ${d.id} AND id_dealer_provider = ${PROVIDER} AND estado = 1 ORDER BY id;`,
    ['id'],
  ).map((r) => Number(r.id))
}

/** Lo que dejó un motor: cada invoice nueva y activa del dealer, ordenada por servicio y department. */
function snapshot(d: Dealer) {
  const invoices = query(
    `SELECT id, statement_type, IFNULL(id_department, ''), IFNULL(id_invoice_service, ''), id_author,
            DATE_FORMAT(fecha_desde, '%Y-%m-%d'), DATE_FORMAT(fecha_hasta, '%Y-%m-%d'), IFNULL(invoice_service_sel_rel, ''), IFNULL(po, '')
       FROM INVOICE_STATEMENT WHERE id > ${maxStatement} AND id_dealer = ${d.id} AND id_dealer_provider = ${PROVIDER} AND estado = 1
      ORDER BY id;`,
    ['id', 'type', 'department', 'service', 'author', 'from', 'to', 'selRel', 'po'],
  )
  const out = invoices.map((inv) => {
    const lines = query(
      `SELECT r.id_invoice, r.id_invoice_service, isr.price FROM INVOICE_STATEMENT_INV_REL r
         JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = r.id_invoice AND isr.id_service_invoice = r.id_invoice_service
        WHERE r.id_statement = ${Number(inv.id)} ORDER BY r.id_invoice, r.id_invoice_service;`,
      ['wo', 'service', 'price'],
    )
    const selected = query(`SELECT id_inv_service FROM INVOICE_STATEMENT_SEL_SER_REL WHERE id_statement = ${Number(inv.id)} ORDER BY id;`, ['s']).map(
      (r) => r.s,
    )
    return {
      type: inv.type,
      department: inv.department,
      service: inv.service,
      author: inv.author,
      from: inv.from,
      to: inv.to,
      selRel: inv.selRel,
      po: inv.po,
      selected,
      lines: lines.map((l) => `${l.wo}/${l.service}`),
      cents: lines.reduce((a, l) => a + Math.round(Number(l.price) * 100), 0),
    }
  })
  return out.sort((a, b) => `${a.service}|${a.department}`.localeCompare(`${b.service}|${b.department}`))
}

/** Borra de la base todo lo que creó la corrida (también las que PRO dio de baja): la copia queda como estaba. */
function purge() {
  const created = query(`SELECT id FROM INVOICE_STATEMENT WHERE id > ${maxStatement} AND id_dealer_provider = ${PROVIDER};`, ['id']).map((r) =>
    Number(r.id),
  )
  if (!created.length) return
  const list = ids(created)
  exec(
    `${deletedSnapshotsSql(created)}
     DELETE FROM LOG_CHANGE WHERE id_invoice_statement IN (${list});
     DELETE FROM INVOICE_STATEMENT_SEL_SER_REL WHERE id_statement IN (${list});
     DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id_statement IN (${list});
     DELETE FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement IN (${list});
     DELETE FROM INVOICE_STATEMENT WHERE id IN (${list});`,
  )
  clearPending(pending, { statements: created })
}

const results: string[] = []

test.describe('paridad PRO ↔ legacy al generar', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeAll(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Parity does not depend on the screen size')
    maxStatement = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM INVOICE_STATEMENT;'))
    pending = pendingMark()
    setRanges()
    for (const d of [D408, D169]) before.set(d.id, pendingWos(d))
    expect(before.get(D408.id)!.length, 'dealer 408 has pending work orders in the range').toBeGreaterThan(10)
    expect(before.get(D169.id)!.length, 'dealer 169 has pending work orders in the range').toBeGreaterThan(3)
  })

  test.afterAll(({}, testInfo) => {
    // Sin las WO leídas todavía no se escribió nada.
    if (testInfo.project.name !== 'desktop' || !before.has(D169.id)) return
    purge()
    for (const d of [D408, D169]) expect(pendingWos(d), `dealer ${d.id}: the work orders are pending again, as before`).toEqual(before.get(d.id))
    const file = resolve(__dirname, '../test-results/wo-to-be-billed-parity.md')
    mkdirSync(resolve(file, '..'), { recursive: true })
    writeFileSync(
      file,
      [
        `Paridad PRO ↔ legacy — empresa ${PROVIDER}, ${new Date().toISOString().slice(0, 10)}`,
        '',
        '| Caso | Dealer y rango | Invoices PRO | Invoices legacy | (WO, servicio) PRO / legacy | Total PRO / legacy | Resultado |',
        '|---|---|---|---|---|---|---|',
        ...results,
        '',
      ].join('\n'),
    )
  })

  for (const c of CASES) {
    test(c.name, async ({ page }) => {
      const d = c.dealer
      const billable = c.ticked ? billableWos(c) : []
      const ticked = (c.ticked ?? []).map((i) => billable[i])
      expect(ticked.every((id) => id != null), 'the ticked work orders exist').toBe(true)

      // 1. PRO: lo que manda la pantalla al confirmar «Generate Invoices».
      await login(page)
      const body = {
        idDealer: d.id,
        dateFrom: d.from,
        dateTo: d.to,
        invoiceType: c.invoiceType,
        includeZero: c.includeZero,
        ...(c.status ? { status: c.status } : {}),
        ...(c.department ? { departments: [c.department] } : {}),
        ...(c.services ? { services: c.services } : {}),
        ...(ticked.length ? { woIds: ticked } : {}),
      }
      const proRes = await page.request.post('/api/srs-kpis/billing/wo-to-be-billed/generate', { data: body, timeout: 120_000 })
      expect(proRes.status(), await proRes.text()).toBe(200)
      const pro = snapshot(d)

      // 2. Se eliminan en PRO, como «Delete invoice» de Invoices: las WO vuelven a quedar pendientes.
      const created = createdActive(d)
      expect(created.length, 'PRO created invoices').toBeGreaterThan(0)
      const del = await page.request.post('/api/srs/php/api/payroll/invoice-statement-delete.php', {
        data: { ids_statement: created },
        timeout: 120_000,
      })
      expect(del.status(), await del.text()).toBe(200)
      expect(createdActive(d), 'the PRO invoices are deleted').toEqual([])
      expect(pendingWos(d), 'after deleting, the work orders are pending again').toEqual(before.get(d.id))

      // 3. Legacy: el mismo pedido que manda la solapa al confirmar (`doGenerateInv`), con la sesión de legacy.
      await legacyLogin(page)
      const form: Record<string, string> = {
        'data[tipo]': 'updatecreate',
        'data[id_dealer]': String(d.id),
        'data[id_dealer_provider]': String(PROVIDER),
        'data[fecha_desde]': d.from,
        'data[fecha_hasta]': d.to,
        'data[type_invoice]': String(c.invoiceType),
        'data[id_inv_service]': c.invoiceType !== 4 ? String(c.services?.[0] ?? '') : (c.services ?? []).join(','),
        'data[id_department]': c.invoiceType !== 4 ? String(c.department ?? '') : '',
        'data[exclude_cero]': c.includeZero ? '1' : '',
        'data[ids_wo]': ticked.join(','),
        'data[id_status_in]': (c.status ?? []).join(','),
      }
      const legacyRes = await page.request.post(`${LEGACY}/modulos/billing/api/api.billing.php`, { form, timeout: 120_000 })
      expect(legacyRes.status()).toBe(200)
      const legacy = snapshot(d)
      purge()

      const pairs = (s: ReturnType<typeof snapshot>) => s.flatMap((i) => i.lines).length
      const cents = (s: ReturnType<typeof snapshot>) => s.reduce((a, i) => a + i.cents, 0)
      const same = JSON.stringify(legacy) === JSON.stringify(pro)
      results.push(
        `| ${c.name} | ${d.id}, ${d.from} … ${d.to} | ${pro.length} | ${legacy.length} | ${pairs(pro)} / ${pairs(legacy)} | $${(cents(pro) / 100).toFixed(2)} / $${(cents(legacy) / 100).toFixed(2)} | ${same ? 'igual' : '**distinto**'} |`,
      )
      expect(pro.length, 'PRO created invoices').toBeGreaterThan(0)
      expect(pro).toEqual(legacy)
    })
  }
})

// ------------------------------------------------------------------ las otras acciones (pedido de Ignacio, 25/11/2026)

const INVOICE_COLUMNS = [
  'id', 'id_car', 'id_dealer_provider', 'id_author', 'id_department', 'id_workflow', 'id_work_order', 'id_approver',
  'id_inspected', 'id_phone', 'wo_nro', 'wo_prefix', 'full_nro', 'stock_number', 'invoice_nro', 'invoice_prefix',
  'fecha_alta', 'fecha_alta_real', 'date_last_chg_workflow', 'time_last_chg_workflow', 'ro', 'po', 'tag', 'miles',
  'salesman', 'promise_datetime', 'observation', 'damage', 'prioridad', 'price', 'approved', 'approved_date', 'inspected',
  'inspected_date', 'internal_inspected', 'not_show_until_approve', 'have_image', 'have_wo_image',
  'has_send_survey_salesperson', 'has_spot', 'wo_imported', 'ro_semi_req', 'po_semi_req', 'stock_semi_req', 'lat', 'lng',
  'import_identifier', 'estado',
]
type Row = Record<string, string | null>

function woRows(woIds: number[]): Row[] {
  return query(`SELECT ${INVOICE_COLUMNS.join(', ')} FROM INVOICE WHERE id IN (${ids(woIds)}) ORDER BY id;`, INVOICE_COLUMNS)
}

/** Lo que cambió en cada WO: columna → valor nuevo. */
function changes(before: Row[], after: Row[]) {
  return after.map((row, i) =>
    Object.fromEntries(Object.entries(row).filter(([k, v]) => before[i][k] !== v)),
  )
}

/** Vuelve cada WO a como estaba, columna por columna. */
function restoreWos(rows: Row[]) {
  for (const row of rows) {
    const set = INVOICE_COLUMNS.filter((c) => c !== 'id').map((c) => `${c} = ${sqlText(row[c])}`).join(', ')
    exec(`UPDATE INVOICE SET ${set} WHERE id = ${Number(row.id)};`)
  }
  clearPending(pending, { workOrders: rows.map((r) => Number(r.id)) })
}

let maxLog = NO_MARK
/** El log que dejó la acción para esas WO (sin id ni fecha). */
function newLogs(woIds: number[]) {
  return query(
    `SELECT id_invoice, id_autor, desc_cambio FROM LOG_CHANGE WHERE id > ${maxLog} AND id_invoice IN (${ids(woIds)}) ORDER BY id_invoice, id;`,
    ['wo', 'author', 'desc'],
  )
}
function purgeLogs(woIds: number[]) {
  exec(`DELETE FROM LOG_CHANGE WHERE id > ${maxLog} AND id_invoice IN (${ids(woIds)});`)
}

/** El servicio que se manda al final del catálogo: el pendiente de ese día con el nombre más tarde en el abecedario. */
let LAST_SERVICE = 0
let LAST_SERVICE_NAME = ''
/** Las WO del dealer 408, elegidas en el `beforeAll` entre las pendientes. */
let WO_INDIVIDUAL = 0 // un servicio con precio
let WO_ONLY_ZERO = 0 // solo un servicio en $0
let WO_DELETE = 0
let WO_DELETE_TWO: number[] = []
const WO_BILLED = 4302089 // TOPWO277, ya facturada
const WO_RO_REQUIRED = 4294534 // MBCW4685, con un servicio que pide RO#
const API_BILLING = '/api/srs-kpis/billing'
const DEALER_OF = (wo: number) => Number(scalar(`SELECT dp.id_dealer FROM INVOICE i JOIN DEPARTMENT dp ON dp.id = i.id_department WHERE i.id = ${wo};`))

const otherResults: string[] = []
const row = (name: string, pro: unknown, legacy: unknown, same: boolean, note = '') =>
  otherResults.push(`| ${name} | ${JSON.stringify(pro)} | ${JSON.stringify(legacy)} | ${same ? 'igual' : note || '**distinto**'} |`)

test.describe('paridad PRO ↔ legacy en la individual, eliminar WO, RO# / PO# y el tope de 100 servicios', () => {
  test.describe.configure({ mode: 'serial' })
  let touched: number[] = []
  let original: Row[] = []
  let lastServiceUse = ''
  let pending613: number[] = []

  test.beforeAll(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Parity does not depend on the screen size')
    maxStatement = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM INVOICE_STATEMENT;'))
    pending = pendingMark()
    maxLog = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM LOG_CHANGE;'))
    setRanges()
    const single = query(
      `SELECT i.id, SUM(isr.price) FROM INVOICE i JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
        WHERE i.id IN (${ids(pendingWos(D408))}) AND WO_HAVE_INVOICE(i.id) = 0 GROUP BY i.id HAVING COUNT(*) = 1 ORDER BY i.id;`,
      ['id', 'price'],
    )
    const priced = single.filter((r) => Number(r.price) > 0).map((r) => Number(r.id))
    const zero = single.filter((r) => Number(r.price) === 0).map((r) => Number(r.id))
    mustHave(priced, 3, 'four pending work orders of dealer 408 with one priced service')
    ;[WO_INDIVIDUAL, WO_DELETE] = priced
    WO_DELETE_TWO = priced.slice(2, 4)
    WO_ONLY_ZERO = mustHave(zero, 0, 'pending work order of dealer 408 with one $0 service')
    touched = [WO_INDIVIDUAL, WO_ONLY_ZERO, WO_DELETE, ...WO_DELETE_TWO, WO_BILLED, WO_RO_REQUIRED]
    original = woRows(touched)
    expect(original.map((r) => Number(r.id))).toEqual([...touched].sort((a, b) => a - b))
    pending613 = pendingWos(D613)
    const last = mustHave(
      query(
        `SELECT sv.id, sv.nombre, sv.use_qty FROM INVOICE_SERVICE sv JOIN INVOICE_SERVICE_REL isr ON isr.id_service_invoice = sv.id
          WHERE isr.id_invoice IN (${ids(pending613)}) ORDER BY sv.nombre DESC, sv.use_qty LIMIT 1;`,
        ['id', 'name', 'use'],
      ),
      0,
      'pending service of dealer 613',
    )
    LAST_SERVICE = Number(last.id)
    LAST_SERVICE_NAME = String(last.name)
    lastServiceUse = String(last.use)
  })

  test.afterAll(({}, testInfo) => {
    // Sin elegir los datos todavía no se escribió nada.
    if (testInfo.project.name !== 'desktop' || !LAST_SERVICE) return
    purge()
    restoreWos(original)
    purgeLogs(touched)
    exec(`UPDATE INVOICE_SERVICE SET use_qty = ${Number(lastServiceUse)} WHERE id = ${LAST_SERVICE};`)
    expect(woRows(touched), 'the work orders are as before').toEqual(original)
    expect(pendingWos(D613), 'dealer 613 is as before').toEqual(pending613)
    const file = resolve(__dirname, '../test-results/wo-to-be-billed-parity-actions.md')
    mkdirSync(resolve(file, '..'), { recursive: true })
    writeFileSync(
      file,
      [
        `Paridad PRO ↔ legacy, las otras acciones — empresa ${PROVIDER}, ${new Date().toISOString().slice(0, 10)}`,
        '',
        '| Caso | PRO | Legacy | Resultado |',
        '|---|---|---|---|',
        ...otherResults,
        '',
      ].join('\n'),
    )
  })

  for (const c of [
    { name: 'Invoice individual de una WO con precio', wo: () => WO_INDIVIDUAL, includeZero: false },
    { name: 'Invoice individual de una WO solo en $0, con Include Zero Value', wo: () => WO_ONLY_ZERO, includeZero: true },
  ]) {
    test(c.name, async ({ page }) => {
      const wo = c.wo()
      const d = { id: DEALER_OF(wo), from: '', to: '' }
      await login(page)
      const proRes = await page.request.post(`${API_BILLING}/wo-to-be-billed/${wo}/individual`, { data: { includeZero: c.includeZero }, timeout: 120_000 })
      expect(proRes.status(), await proRes.text()).toBe(200)
      const pro = snapshot(d)
      const created = createdActive(d)
      expect(created.length, 'PRO created the invoice').toBe(1)
      const del = await page.request.post('/api/srs/php/api/payroll/invoice-statement-delete.php', { data: { ids_statement: created } })
      expect(del.status(), await del.text()).toBe(200)
      expect(createdActive(d)).toEqual([])

      // Legacy: «Yes, Invoice it!» de la fila manda el formulario del PDF con generate_inv=1 (`printPdf(id, 1)`).
      await legacyLogin(page)
      const legacyRes = await page.request.post(`${LEGACY}/modulos/invoices/php/invoice_pdf.php`, {
        form: { id_invoice: String(wo), ids_invoices: '', generate_inv: '1', exclude_cero: c.includeZero ? '1' : '' },
        timeout: 120_000,
      })
      expect(legacyRes.status()).toBe(200)
      const legacy = snapshot(d)
      purge()
      const same = JSON.stringify(pro) === JSON.stringify(legacy)
      row(c.name, pro.map((i) => ({ type: i.type, from: i.from, to: i.to, author: i.author, lines: i.lines, $: i.cents / 100 })), legacy.map((i) => ({ type: i.type, from: i.from, to: i.to, author: i.author, lines: i.lines, $: i.cents / 100 })), same)
      expect(pro).toEqual(legacy)
    })
  }

  for (const c of [
    { name: 'Eliminar una WO', wos: () => [WO_DELETE] },
    { name: 'Eliminar dos WO tildadas («Delete selected»)', wos: () => WO_DELETE_TWO },
    { name: 'Eliminar una WO ya facturada: no se elimina', wos: () => [WO_BILLED] },
  ]) {
    test(c.name, async ({ page }) => {
      const wos = c.wos()
      const before = woRows(wos)
      await login(page)
      const proRes = await page.request.post(`${API_BILLING}/work-orders/delete`, { data: { ids: wos, bulk: wos.length > 1 } })
      const proBody = await proRes.json().catch(() => null)
      const pro = { changes: changes(before, woRows(wos)), logs: newLogs(wos) }
      restoreWos(before)
      purgeLogs(wos)

      // Legacy: la papelera de la fila y «Delete selected» llaman, de a una, a `deleteInvoice` (`eliminarAllDoWO`).
      await legacyLogin(page)
      const legacyMsgs: string[] = []
      for (const wo of wos) {
        const res = await page.request.post(`${LEGACY}/modulos/invoices/api/api.invoice.php`, { form: { 'data[tipo]': 'deleteInvoice', 'data[id_invoice]': String(wo) } })
        legacyMsgs.push((await res.text()).slice(0, 200))
      }
      const legacy = { changes: changes(before, woRows(wos)), logs: newLogs(wos) }
      restoreWos(before)
      purgeLogs(wos)

      const same = JSON.stringify(pro) === JSON.stringify(legacy)
      row(c.name, { ...pro, response: proBody }, { ...legacy, response: legacyMsgs }, same)
      expect(pro).toEqual(legacy)
    })
  }

  for (const c of [
    { name: 'RO#: escribir «abc1»', wo: () => WO_DELETE, field: 'ro' as const, value: 'abc1' },
    { name: 'PO#: escribir «p-9»', wo: () => WO_DELETE, field: 'po' as const, value: 'p-9' },
    { name: 'RO# vacío en una WO que lo pide: no se guarda', wo: () => WO_RO_REQUIRED, field: 'ro' as const, value: '' },
  ]) {
    test(c.name, async ({ page }) => {
      const wo = c.wo()
      const before = woRows([wo])
      await login(page)
      const proRes = await page.request.put(`${API_BILLING}/work-orders/${wo}/ro-po`, { data: { field: c.field, value: c.value } })
      const proStatus = proRes.status()
      const pro = { changes: changes(before, woRows([wo])), logs: newLogs([wo]) }
      restoreWos(before)
      purgeLogs([wo])

      // Legacy: la edición en la celda de la grilla (`api.datatable.edit.php`, `edit_datatable`).
      await legacyLogin(page)
      await page.request.post(`${LEGACY}/modulos/invoices/api/api.datatable.edit.php`, {
        form: { tipo: 'edit_datatable', id: String(wo), column: c.field, value: c.value },
      })
      const legacy = { changes: changes(before, woRows([wo])), logs: newLogs([wo]) }
      restoreWos(before)
      purgeLogs([wo])

      const same = JSON.stringify(pro) === JSON.stringify(legacy)
      row(c.name, { ...pro, status: proStatus }, legacy, same)
      expect(pro).toEqual(legacy)
    })
  }

  test('Tope de 100 servicios (D9): «by Services» sin servicio, con un servicio pendiente después del puesto 100 del catálogo', async ({ page }) => {
    exec(`UPDATE INVOICE_SERVICE SET use_qty = 0 WHERE id = ${LAST_SERVICE};`)
    try {
      await login(page)
      const proRes = await page.request.post('/api/srs-kpis/billing/wo-to-be-billed/generate', {
        data: { idDealer: D613.id, dateFrom: D613.from, dateTo: D613.to, invoiceType: 2, includeZero: true },
        timeout: 120_000,
      })
      expect(proRes.status(), await proRes.text()).toBe(200)
      const pro = snapshot(D613)
      const created = createdActive(D613)
      const del = await page.request.post('/api/srs/php/api/payroll/invoice-statement-delete.php', { data: { ids_statement: created }, timeout: 120_000 })
      expect(del.status(), await del.text()).toBe(200)
      expect(createdActive(D613)).toEqual([])

      await legacyLogin(page)
      const legacyRes = await page.request.post(`${LEGACY}/modulos/billing/api/api.billing.php`, {
        form: {
          'data[tipo]': 'updatecreate',
          'data[id_dealer]': String(D613.id),
          'data[id_dealer_provider]': String(PROVIDER),
          'data[fecha_desde]': D613.from,
          'data[fecha_hasta]': D613.to,
          'data[type_invoice]': '2',
          'data[id_inv_service]': '',
          'data[id_department]': '',
          'data[exclude_cero]': '1',
          'data[ids_wo]': '',
          'data[id_status_in]': '',
        },
        timeout: 300_000,
      })
      expect(legacyRes.status()).toBe(200)
      const legacy = snapshot(D613)
      purge()

      // Lo esperado (D9): todo igual, salvo la invoice del servicio que pasa el puesto 100, que legacy no factura.
      const proWithoutLast = pro.filter((i) => i.service !== String(LAST_SERVICE))
      const last = pro.filter((i) => i.service === String(LAST_SERVICE))
      const cents = (s: ReturnType<typeof snapshot>) => s.reduce((a, i) => a + i.cents, 0)
      row(
        'Tope de 100 servicios (D9), dealer 613',
        { invoices: pro.length, total: cents(pro) / 100 },
        { invoices: legacy.length, total: cents(legacy) / 100 },
        false,
        `diferencia esperada: PRO factura también «${LAST_SERVICE_NAME}» (${last.map((i) => i.lines.length)} WO, $${cents(last) / 100}); el resto, igual`,
      )
      expect(last.length, 'PRO invoices the service past the 100th').toBe(1)
      expect(legacy.some((i) => i.service === String(LAST_SERVICE)), 'legacy does not').toBe(false)
      expect(proWithoutLast).toEqual(legacy)
    } finally {
      exec(`UPDATE INVOICE_SERVICE SET use_qty = ${Number(lastServiceUse)} WHERE id = ${LAST_SERVICE};`)
    }
  })
})
