/**
 * Certificación de paridad de Reconciliations entre legacy y PRO (plans/plan-reconciliations-v0, T11.3): para cada caso
 * de una tabla fija, concilia en **PRO** (los pedidos que manda la pantalla al BFF), saca una foto de la base y borra lo
 * creado; después hace lo mismo en **legacy** (los pedidos de `app.binvoice_modal_recon.js` a `api.reconciliation.php` y
 * `api.billing.php`), saca la foto y borra. Compara las dos fotos.
 *
 * Fuera del gate: corre contra http://srs.com y http://pro.srs.com locales y la copia local de la base, con el usuario de
 * `.env.e2e.local` (Admin Company de Auto Wax, empresa 79). Solo en el proyecto `desktop`: no mira pantalla.
 *
 * La foto: el cheque (`BILLING`: dealer, empresa, Check #, Amount, Notes, Check Date, workflow, is_partial, estado,
 * autor), sus filas (`BILLING_WO_REL`: invoice entera o línea y `nro_billed`), el total aplicado
 * (`GET_TOTAL_BY_BILLING`) y el estado de pago de cada invoice tocada (`GET_STATEMENT_PAYMENT_STATUS`). En PRO, además,
 * la tabla de la 038 tiene que dar lo mismo que la función (PRO la recalcula en la misma transacción).
 *
 * Diferencia esperada (plan, P4): «Delete» en legacy solo apaga el cheque (`estado=0`) y deja sus filas; PRO las borra.
 * El estado de pago de las invoices da igual, porque las funciones ya no cuentan un cheque apagado.
 *
 * Cada caso deja la copia como estaba: borra cheques, filas y log, las anotaciones de los triggers, y recalcula el estado
 * de pago de las invoices tocadas. El resultado queda en `test-results/reconciliations-parity.md` y se copia a AVANCE.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, LEGACY, legacyLogin, login } from './helpers'
import { NO_MARK, exec, ids, lastWorkDay, mustHave, query, requireLocalDb, scalar, sqlText, unpaidInvoices } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const PROVIDER = 79
const D664 = 664 // AutoNation Chevrolet Pembroke Pines
const D290 = 290
/** Sin cobrar, elegidas en el `beforeAll`. */
let WO1 = 0 // invoice de WO
let WO1_NUMBER = ''
let WO2 = 0 // otra invoice de WO
let WO2_LINES: number[] = []
let GEN = 0 // Generic sin ponchadas
let GEN_LINE = 0
let TTK = 0
let DISCOUNT = 0 // dealer 290, con descuento
let ready = false
/** Dos WO de dos invoices distintas, para el filtro de WO (salen por línea). */
let WOS_FILTER: string[] = []
/** Un Check # que el dealer 664 ya tiene. */
const TAKEN_CHECK = '3400334504'

const API = '/api/srs-kpis/billing/reconciliations'
const RECON = `${LEGACY}/modulos/billing/api/api.reconciliation.php`
const BILLING = `${LEGACY}/modulos/billing/api/api.billing.php`

type Item = { whole: number } | { line: number; invoice: number; generic?: boolean }
type Plan = {
  dealer: number
  amount: number | 'open'
  notes?: string
  items: Item[]
  /** El filtro de WO de PRO decide las líneas (caso 3). */
  wos?: string[]
  complete?: boolean
  edit?: { checkNumber: string; amount: number; checkDate: string }
  remove?: boolean
}
type Case = { name: string; plan?: () => Plan; duplicate?: boolean; skip?: string; genericPunches?: boolean }

/**
 * Caso 6: la copia no tiene ninguna Generic con ponchadas sin cobrar, así que la prueba crea una con el pedido de la
 * pantalla de Generic de legacy (`generateInvoice`, `public/php/api/modulos/invoice/InvoiceHelper.php`): las ponchadas sin
 * facturar de un Valet del dealer 628, que tiene tarifa (importe > 0). Se borra al terminar.
 */
const GEN_PUNCH = { dealer: 628, employee: 9956, from: '2026-10-01', to: '' }
let maxStatement = NO_MARK
/** Las que creó la corrida, por la base y no por la respuesta: legacy puede grabarla y la respuesta perderse. */
const createdGenerics = () =>
  query(
    `SELECT id FROM INVOICE_STATEMENT WHERE id > ${maxStatement} AND id_dealer_provider = ${PROVIDER} AND id_dealer = ${GEN_PUNCH.dealer} AND statement_type = 6;`,
    ['id'],
  ).map((r) => Number(r.id))

const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
const YESTERDAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(Date.now() - 86_400_000))

const CASES: Case[] = [
  { name: '1. Invoice entera', plan: () => ({ dealer: D664, amount: 500, items: [{ whole: WO1 }] }) },
  {
    name: '2. Varias líneas de una invoice de WO',
    plan: () => ({ dealer: D664, amount: 100, items: WO2_LINES.map((line) => ({ line, invoice: WO2 })) }),
  },
  { name: '3. Filtro de varias WO (líneas de dos invoices)', plan: () => ({ dealer: D664, amount: 100, items: [], wos: WOS_FILTER }) },
  { name: '4. Generic, por línea', plan: () => ({ dealer: D664, amount: 50, items: [{ line: GEN_LINE, invoice: GEN, generic: true }] }) },
  { name: '5. TTK entera', plan: () => ({ dealer: D664, amount: 1000, items: [{ whole: TTK }] }) },
  {
    name: '6. Generic con ponchadas, entera (y PRO no la deja por línea)',
    genericPunches: true,
  },
  { name: '7. Invoice con descuento', plan: () => ({ dealer: D290, amount: 500, items: [{ whole: DISCOUNT }] }) },
  { name: '8. Cheque con saldo, completo', plan: () => ({ dealer: D664, amount: 5000, items: [{ whole: WO1 }], complete: true }) },
  {
    name: '9. Complete con Balance $0.00 y Notes',
    plan: () => ({ dealer: D664, amount: 'open', notes: 'e2e parity', items: [{ whole: WO1 }], complete: true }),
  },
  {
    name: '10. Editar un Reconciled (Check #, Amount y Check Date)',
    plan: () => ({ dealer: D664, amount: 300, items: [{ whole: WO1 }], complete: true, edit: { checkNumber: '', amount: 321.5, checkDate: YESTERDAY } }),
  },
  { name: '11. Delete', plan: () => ({ dealer: D664, amount: 200, items: [{ whole: WO1 }, ...WO2_LINES.map((line) => ({ line, invoice: WO2 }))], remove: true }) },
  { name: '12. Check # repetido', duplicate: true },
]

// ------------------------------------------------------------------ la base

let maxBilling = NO_MARK
let maxLog = NO_MARK
let maxPending = NO_MARK

function createdChecks(): number[] {
  return query(`SELECT id FROM BILLING WHERE id > ${maxBilling};`, ['id']).map((r) => Number(r.id))
}

function touchedInvoices(plan: Plan, lines: number[]): number[] {
  const out = new Set<number>()
  for (const item of plan.items) out.add('whole' in item ? item.whole : item.invoice)
  if (lines.length) {
    for (const r of query(`SELECT DISTINCT id_statement FROM INVOICE_STATEMENT_INV_REL WHERE id IN (${ids(lines)});`, ['s'])) out.add(Number(r.s))
  }
  return [...out].sort((a, b) => a - b)
}

/** El estado de pago (038) y lo que lee Invoices de legacy (`InvoiceStatementDao.php:187-188`) de cada invoice. */
function payStatus(invoices: number[]) {
  return invoices.map((s) => {
    const r = query(
      `SELECT GET_STATEMENT_PAYMENT_STATUS(${s}), IS_STATEMENT_BILLED(${s}), IS_STATEMENT_PARTIAL_OR_FULL_BILLED(${s});`,
      ['status', 'billed', 'partial'],
    )[0]
    return { invoice: s, status: r.status, billed: r.billed, partial: r.partial }
  })
}

function payTable(invoices: number[]) {
  return invoices.map((s) => scalar(`SELECT payment_status FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement=${s};`))
}

/** El «amountAdded» que muestra el modal de legacy (`get-bill-by-id`), para el cheque de cualquiera de los dos. */
async function amountAdded(page: Page, idCheck: number): Promise<string> {
  const res = await page.request.post(BILLING, { form: { 'data[tipo]': 'get-bill-by-id', 'data[id_reconciliation]': String(idCheck) } })
  const body = (await res.json()) as { status: string; data: { amountAdded: number | string } | null }
  expect(body.status).toBe('success')
  return Number(body.data!.amountAdded).toFixed(2)
}

/** La foto de un cheque y de las invoices que tocó. */
function snapshot(idCheck: number, invoices: number[]) {
  const check = query(
    `SELECT id_dealer, id_dealer_provider, check_number, amount, IFNULL(observation, '<null>'), DATE_FORMAT(fecha, '%Y-%m-%d'),
            workflow, is_partial, estado, id_autor
       FROM BILLING WHERE id = ${idCheck};`,
    ['dealer', 'provider', 'checkNumber', 'amount', 'notes', 'checkDate', 'workflow', 'isPartial', 'estado', 'author'],
  )[0]
  const items = query(
    `SELECT IFNULL(id_statement, ''), IFNULL(id_statement_inv_rel, ''), nro_billed FROM BILLING_WO_REL WHERE id_billing = ${idCheck}
      ORDER BY id_statement, id_statement_inv_rel;`,
    ['whole', 'line', 'nro'],
  )
  const total = scalar(`SELECT ROUND(IFNULL(GET_TOTAL_BY_BILLING(${idCheck}), 0), 2);`)
  return { check, items, total, pay: payStatus(invoices) }
}

/** Borra lo que creó el caso y recalcula el estado de pago de lo que tocó: la copia queda como estaba. */
function purge(invoices: number[]) {
  const created = createdChecks()
  if (created.length) {
    exec(
      `DELETE FROM BILLING_WO_REL WHERE id_billing IN (${ids(created)});
       DELETE FROM LOG_CHANGE WHERE id > ${maxLog} AND id_billing IN (${ids(created)});
       DELETE FROM BILLING WHERE id IN (${ids(created)});`,
    )
  }
  exec(`DELETE FROM PAY_STATUS_PENDING WHERE id > ${maxPending};`)
  if (invoices.length) {
    exec(
      `REPLACE INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status, fecha)
         SELECT id, GET_STATEMENT_PAYMENT_STATUS(id), NOW() FROM INVOICE_STATEMENT WHERE id IN (${ids(invoices)});`,
    )
  }
  expect(createdChecks(), 'the copy has no checks of the case').toEqual([])
}

// ------------------------------------------------------------------ PRO (el BFF, como la pantalla)

async function proOk<T>(res: Awaited<ReturnType<Page['request']['get']>>): Promise<T> {
  expect(res.status(), await res.text()).toBeLessThan(300)
  return (await res.json()) as T
}

type Detail = { id: number; amount: number; total: number; checkNumber: string | null; notes: string | null; checkDate: string }

/** Lo que el filtro de WO de PRO deja tildar: las líneas que coinciden, invoice por invoice. */
async function proLinesForWos(page: Page, dealer: number, idBilling: number, wos: string[]): Promise<number[]> {
  const wosQs = encodeURIComponent(wos.join(','))
  const open = await proOk<{ results: Array<{ idStatement: number; linesOnly: boolean }> }>(
    await page.request.get(`${API}/open-invoices?idDealer=${dealer}&idBilling=${idBilling}&wos=${wosQs}&page=1&pageSize=100`),
  )
  expect(open.results.length, 'the WO filter finds two invoices').toBe(2)
  expect(open.results.every((r) => r.linesOnly), 'with the WO filter, invoices go by line').toBe(true)
  const lines: number[] = []
  for (const inv of open.results) {
    const res = await proOk<{ results: Array<{ idStatementInvRel: number; state: string }> }>(
      await page.request.get(`${API}/open-invoices/${inv.idStatement}/lines?idDealer=${dealer}&idBilling=${idBilling}&wos=${wosQs}`),
    )
    lines.push(...res.results.filter((l) => l.state === 'open').map((l) => l.idStatementInvRel))
  }
  return lines.sort((a, b) => a - b)
}

async function openAmount(page: Page, dealer: number, invoice: number): Promise<number> {
  const open = await proOk<{ results: Array<{ idStatement: number; open: number }> }>(
    await page.request.get(`${API}/open-invoices?idDealer=${dealer}&q=${encodeURIComponent(WO1_NUMBER)}&page=1&pageSize=50`),
  )
  const row = open.results.find((r) => r.idStatement === invoice)
  expect(row, `invoice ${invoice} is open in PRO`).toBeTruthy()
  return row!.open
}

async function runPro(page: Page, plan: Plan, checkNumber: string, amount: number): Promise<{ id: number; lines: number[] }> {
  const started = await proOk<Detail>(
    await page.request.post(API, {
      data: { idDealer: plan.dealer, checkNumber, checkDate: TODAY, amount, notes: plan.notes ?? null },
    }),
  )
  const id = started.id
  const lines = plan.wos ? await proLinesForWos(page, plan.dealer, id, plan.wos) : []
  const add = [
    ...plan.items.map((i) => ('whole' in i ? { idStatement: i.whole } : { idStatementInvRel: i.line })),
    ...lines.map((idStatementInvRel) => ({ idStatementInvRel })),
  ]
  let detail = await proOk<Detail>(await page.request.post(`${API}/${id}/items`, { data: { add } }))
  if (plan.complete) {
    detail = await proOk<Detail>(await page.request.post(`${API}/${id}/complete`, { data: { amount: detail.amount, total: detail.total } }))
  }
  if (plan.edit) {
    await proOk<Detail>(
      await page.request.put(`${API}/${id}`, {
        data: { checkNumber: plan.edit.checkNumber, checkDate: plan.edit.checkDate, amount: plan.edit.amount, notes: detail.notes },
      }),
    )
  }
  if (plan.remove) await proOk(await page.request.post(`${API}/${id}/delete`, { data: {} }))
  return { id, lines }
}

// ------------------------------------------------------------------ legacy (los pedidos de app.binvoice_modal_recon.js)

async function legacyPost(page: Page, url: string, data: Record<string, string | number>) {
  const form: Record<string, string> = {}
  for (const [k, v] of Object.entries(data)) form[`data[${k}]`] = String(v)
  const res = await page.request.post(url, { form })
  expect(res.ok()).toBe(true)
  return (await res.json()) as { status: string; error: { message: string } }
}

async function legacyOk(page: Page, url: string, data: Record<string, string | number>) {
  const body = await legacyPost(page, url, data)
  expect(body.status, `${String(data.tipo)}: ${body.error?.message}`).toBe('success')
}

async function runLegacy(page: Page, plan: Plan, checkNumber: string, amount: number, lines: number[]): Promise<number> {
  await legacyOk(page, RECON, {
    tipo: 'updatecreate',
    id_reconciliation: '',
    id_dealer: plan.dealer,
    check_number: checkNumber,
    check_amount: amount.toFixed(2),
    check_date: TODAY,
    estado: 1,
    workflow: 0,
    tipo_recon: '',
  })
  const id = Number(
    scalar(`SELECT id FROM BILLING WHERE id > ${maxBilling} AND id_dealer = ${plan.dealer} AND check_number = ${sqlText(checkNumber)} AND estado = 1;`),
  )
  expect(id, 'legacy created the check').toBeGreaterThan(maxBilling)
  for (const item of plan.items) {
    if ('whole' in item) {
      await legacyOk(page, BILLING, { tipo: 'addDeleteItemBilling', id_statement: item.whole, id_reconciliation: id, checked: 1 })
    } else if (item.generic) {
      await legacyOk(page, BILLING, {
        tipo: 'addDeleteInvStatInvRelBillingGeneric',
        id_invoice_statement_inv_rel: item.line,
        id_reconciliation: id,
        checked: 1,
        is_ttk: 0,
        idStatement: item.invoice,
      })
    } else {
      await legacyOk(page, BILLING, { tipo: 'addDeleteInvStatInvRelBilling', id_invoice_statement_inv_rel: item.line, id_reconciliation: id, checked: 1 })
    }
  }
  for (const line of lines) {
    await legacyOk(page, BILLING, { tipo: 'addDeleteInvStatInvRelBilling', id_invoice_statement_inv_rel: line, id_reconciliation: id, checked: 1 })
  }
  if (plan.complete) await legacyOk(page, BILLING, { tipo: 'confirmRecon', id_reconciliation: id, obs: plan.notes ?? '' })
  if (plan.edit) {
    await legacyOk(page, RECON, {
      tipo: 'updatecreate',
      id_reconciliation: id,
      id_dealer: plan.dealer,
      check_number: plan.edit.checkNumber,
      check_amount: plan.edit.amount.toFixed(2),
      check_date: plan.edit.checkDate,
      estado: 1,
      workflow: 1,
      tipo_recon: '',
    })
  }
  if (plan.remove) await legacyOk(page, BILLING, { tipo: 'deteleBill', id_reconciliation: id })
  return id
}

// ------------------------------------------------------------------ caso 6: la Generic con ponchadas

/** Crea la Generic con ponchadas en legacy, comprueba que PRO no la deja por línea y devuelve el plan del caso. */
async function genericWithPunchesPlan(page: Page): Promise<Plan> {
  const before = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM INVOICE_STATEMENT;'))
  const list = [{ amount: 0, description: 'E2E punches', units: '', billingWoRel: '', ttk: { id: GEN_PUNCH.employee }, onlyForTimecard: false }]
  const res = await page.request.post(`${LEGACY}/php/api/modulos/invoice/generateInvoice`, {
    data: { idDealer: GEN_PUNCH.dealer, date: GEN_PUNCH.from, dateto: GEN_PUNCH.to, note: '', headerNote: '', list: JSON.stringify(list) },
  })
  expect(res.ok()).toBe(true)
  expect(((await res.json()) as { status: string }).status).toBe('success')
  const id = Number(
    scalar(`SELECT MAX(id) FROM INVOICE_STATEMENT WHERE id > ${before} AND statement_type = 6 AND id_dealer = ${GEN_PUNCH.dealer} AND estado = 1;`),
  )
  expect(id, 'legacy created the Generic').toBeGreaterThan(before)
  const punches = query(
    `SELECT id, IFNULL(amount, 0) FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ${id} AND id_employee_work IS NOT NULL ORDER BY id;`,
    ['id', 'amount'],
  )
  expect(punches.length, 'the Generic has punches').toBeGreaterThan(0)
  expect(punches.some((p) => Number(p.amount) > 0), 'the punches are billable (amount > 0)').toBe(true)
  expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${id});`)).toBe('0')

  // PRO no la deja pagar por línea (D19): 400 con el motivo, y no graba nada.
  const tmp = await page.request.post(API, {
    data: { idDealer: GEN_PUNCH.dealer, checkNumber: `79${String(Date.now()).slice(-7)}`, checkDate: TODAY, amount: 1, notes: null },
  })
  expect(tmp.status(), await tmp.text()).toBe(200)
  const tmpId = ((await tmp.json()) as { id: number }).id
  const byLine = await page.request.post(`${API}/${tmpId}/items`, { data: { add: [{ idStatementInvRel: Number(punches[0].id) }] } })
  expect(byLine.status()).toBe(400)
  expect(await byLine.text()).toContain('reconciled whole, not by line')
  expect(scalar(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing = ${tmpId};`)).toBe('0')
  purge([id])

  const total = Number(scalar(`SELECT ROUND(SUM(IFNULL(amount, 0)), 2) FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ${id};`))
  return { dealer: GEN_PUNCH.dealer, amount: Math.ceil(total), items: [{ whole: id }] }
}

/** Borra las Generic que creó el caso 6, con sus líneas, log y anotaciones. */
function deleteGenerics() {
  for (const id of createdGenerics()) {
    exec(
      `DELETE FROM LOG_CHANGE WHERE id_invoice_statement = ${id};
       DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ${id};
       DELETE FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement = ${id};
       DELETE FROM INVOICE_STATEMENT WHERE id = ${id};`,
    )
  }
  exec(`DELETE FROM PAY_STATUS_PENDING WHERE id > ${maxPending};`)
  expect(createdGenerics()).toEqual([])
}

// ------------------------------------------------------------------ los casos

type Snap = ReturnType<typeof snapshot> & { added: string }

const results: string[] = []

test.describe('paridad legacy ↔ PRO al conciliar', () => {
  test.describe.configure({ mode: 'serial' })

  test.beforeAll(({}, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Parity does not depend on the screen size')
    maxStatement = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM INVOICE_STATEMENT;'))
    maxBilling = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM BILLING;'))
    maxLog = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM LOG_CHANGE;'))
    maxPending = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM PAY_STATUS_PENDING;'))
    const unpaidWo = unpaidInvoices(D664, 2, { minLines: 3 })
    const [one, two] = [0, 1].map((n) => mustHave(unpaidWo, n, `two unpaid work order invoices of dealer ${D664}`))
    ;[WO1, WO1_NUMBER, WO2] = [one.id, one.nro, two.id]
    GEN = mustHave(unpaidInvoices(D664, 6, { punches: false }), 0, `unpaid Generic without punches of dealer ${D664}`).id
    TTK = mustHave(unpaidInvoices(D664, 5), 0, `unpaid TTK invoice of dealer ${D664}`).id
    DISCOUNT = mustHave(unpaidInvoices(D290, 2, { discount: true }), 0, `unpaid invoice with discount of dealer ${D290}`).id
    const linesOf = (s: number) =>
      query(`SELECT id FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ${s} ORDER BY id;`, ['id']).map((r) => Number(r.id))
    WO2_LINES = linesOf(WO2).slice(0, 2)
    GEN_LINE = linesOf(GEN)[0]
    // Una WO de cada una que no esté en otra invoice activa: el filtro tiene que encontrar justo esas dos.
    WOS_FILTER = [WO1, WO2].map((s) =>
      String(
        mustHave(
          query(
            `SELECT i.full_nro FROM INVOICE_STATEMENT_INV_REL r JOIN INVOICE i ON i.id = r.id_invoice
              WHERE r.id_statement = ${s}
                AND (SELECT COUNT(DISTINCT s2.id) FROM INVOICE_STATEMENT_INV_REL r2 JOIN INVOICE_STATEMENT s2 ON s2.id = r2.id_statement AND s2.estado = 1
                      WHERE r2.id_invoice = i.id) = 1
              ORDER BY r.id LIMIT 1;`,
            ['nro'],
          ),
          0,
          `work order only in invoice ${s}`,
        ).nro,
      ),
    )
    GEN_PUNCH.to = lastWorkDay()
    for (const s of [WO1, WO2, GEN, TTK, DISCOUNT]) {
      expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${s});`), `invoice ${s} is unpaid in the copy`).toBe('0')
    }
    ready = true
  })

  test.afterAll(({}, testInfo) => {
    if (testInfo.project.name !== 'desktop') return
    // Si no terminó de elegirlas, no escribió nada.
    if (!ready) return
    purge([WO1, WO2, GEN, TTK, DISCOUNT])
    deleteGenerics()
    const file = resolve(__dirname, '../test-results/reconciliations-parity.md')
    mkdirSync(resolve(file, '..'), { recursive: true })
    writeFileSync(
      file,
      [
        `Paridad legacy ↔ PRO en Reconciliations — empresa ${PROVIDER}, ${TODAY}`,
        '',
        '| Caso | Filas PRO / legacy | Total PRO / legacy | amountAdded PRO / legacy | Estado de pago PRO / legacy | Resultado |',
        '|---|---|---|---|---|---|',
        ...results,
        '',
      ].join('\n'),
    )
  })

  for (const c of CASES) {
    test(c.name, async ({ page }) => {
      test.setTimeout(180_000)
      if (c.skip) {
        results.push(`| ${c.name} | — | — | — | — | no se probó: ${c.skip} |`)
        test.skip(true, c.skip)
      }
      await login(page)
      await legacyLogin(page)

      if (c.duplicate) {
        // PRO: Start con un Check # que el dealer ya tiene.
        const pro = await page.request.post(API, { data: { idDealer: D664, checkNumber: TAKEN_CHECK, checkDate: TODAY, amount: 10, notes: null } })
        expect(pro.status()).toBe(400)
        const proBody = (await pro.json()) as { message?: string }
        expect(JSON.stringify(proBody)).toContain('already exists')
        // Legacy: el alta con el mismo Check #.
        const legacy = await legacyPost(page, RECON, {
          tipo: 'updatecreate',
          id_reconciliation: '',
          id_dealer: D664,
          check_number: TAKEN_CHECK,
          check_amount: '10.00',
          check_date: TODAY,
          estado: 1,
          workflow: 0,
          tipo_recon: '',
        })
        expect(legacy.status).toBe('fail')
        expect(legacy.error.message).toBe('Check Exists')
        expect(createdChecks(), 'neither created a check').toEqual([])
        results.push(`| ${c.name} | 0 / 0 | — | — | — | igual: los dos lo rechazan (PRO 400 «already exists», legacy «Check Exists») |`)
        return
      }

      const plan = c.genericPunches ? await genericWithPunchesPlan(page) : c.plan!()
      const checkNumber = `77${String(Date.now()).slice(-7)}`
      const amount = plan.amount === 'open' ? await openAmount(page, plan.dealer, WO1) : plan.amount
      const edit = plan.edit ? { ...plan.edit, checkNumber: `${checkNumber}1` } : undefined
      const run = { ...plan, edit }

      // 1. PRO.
      let proId = 0
      let lines: number[] = []
      let invoices = touchedInvoices(plan, [])
      let pro: Snap
      try {
        ;({ id: proId, lines } = await runPro(page, run, checkNumber, amount))
        invoices = touchedInvoices(plan, lines)
        if (plan.wos) {
          const expected = query(
            `SELECT r.id FROM INVOICE_STATEMENT_INV_REL r JOIN INVOICE i ON i.id = r.id_invoice
               WHERE r.id_statement IN (${ids([WO1, WO2])}) AND i.full_nro IN (${plan.wos.map((w) => sqlText(w)).join(',')}) ORDER BY r.id;`,
            ['id'],
          ).map((r) => Number(r.id))
          expect(lines, 'the WO filter gives the lines of those WO').toEqual(expected)
        }
        pro = { ...snapshot(proId, invoices), added: await amountAdded(page, proId) }
        expect(payTable(invoices), 'PRO: the 038 table matches the function').toEqual(pro.pay.map((p) => p.status))
      } finally {
        purge(invoices)
      }

      // 2. Legacy, con el mismo Check #.
      let legacy: Snap
      try {
        const legacyId = await runLegacy(page, run, checkNumber, amount, lines)
        legacy = { ...snapshot(legacyId, invoices), added: await amountAdded(page, legacyId) }
      } finally {
        purge(invoices)
      }

      // 3. La comparación.
      const sameItems = JSON.stringify(pro.items) === JSON.stringify(legacy.items)
      if (plan.remove) {
        // P4: legacy deja las filas de un cheque apagado; PRO las borra. Lo demás, igual.
        expect(pro.items, 'PRO deletes the rows of a deleted check').toEqual([])
        expect(legacy.items.length, 'legacy keeps the rows of a deleted check').toBeGreaterThan(0)
        expect(pro.check).toEqual(legacy.check)
        expect(pro.pay).toEqual(legacy.pay)
      } else {
        expect(pro).toEqual(legacy)
      }
      const fmtPay = (p: Array<{ status: string | null }>) => p.map((x) => x.status).join(',')
      results.push(
        `| ${c.name} | ${pro.items.length} / ${legacy.items.length} | ${pro.total} / ${legacy.total} | ${pro.added} / ${legacy.added} | ${fmtPay(pro.pay)} / ${fmtPay(legacy.pay)} | ${
          plan.remove ? (sameItems ? 'igual' : 'diferencia esperada (P4): legacy deja las filas; cheque y estado de pago, iguales') : 'igual'
        } |`,
      )
    })
  }
})
