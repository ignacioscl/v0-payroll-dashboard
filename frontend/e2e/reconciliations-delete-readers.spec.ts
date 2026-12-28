/**
 * P4 (plans/plan-reconciliations-v0, T11.8): «Delete» en PRO borra las filas del cheque (legacy solo lo apaga). Antes,
 * durante y después de un cheque de prueba que se borra en PRO, lo que leen las otras pantallas tiene que dar lo esperado:
 *
 * - Invoices de PRO: con el cheque, la invoice figura cobrada con su Check #; borrado, ninguna invoice lo nombra.
 * - Invoices de legacy: `IS_STATEMENT_BILLED` (lo que lee su lista, `InvoiceStatementDao.php:187`) en 1 y vuelve a 0.
 * - Open Invoices (As of un domingo posterior a la invoice): baja exactamente lo abierto de la invoice y vuelve al centavo.
 * - Collections: el Outstanding AR del dealer baja lo mismo y vuelve al centavo.
 *
 * Fuera del gate, contra la copia local (Admin Company de Auto Wax). Deja la copia como estaba.
 */
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, login } from './helpers'
import { addDays, exec, ids, lastWorkDay, mustHave, query, requireLocalDb, scalar, unpaidInvoices } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const DEALER = 664
/** Se eligen al empezar: una invoice de WO sin cobrar con el período más viejo, y un domingo posterior para «As of». */
let INVOICE = 0
let INVOICE_NRO = ''
let AS_OF = ''
let FROM = ''
let TO = ''
const API = '/api/srs-kpis/billing/reconciliations'
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

const cents = (v: number | string | null | undefined) => Math.round(Number(v ?? 0) * 100)

async function getJson<T>(page: Page, url: string): Promise<T> {
  const res = await page.request.get(url, { timeout: 120_000 })
  expect(res.status(), `${url}: ${await res.text()}`).toBe(200)
  return (await res.json()) as T
}

async function readers(page: Page, checkNumber: string) {
  const report = await getJson<{ totals: { total: number } }>(page, `/api/srs-kpis/kpis/billing/open-invoices?asOf=${AS_OF}&idDealer=${DEALER}`)
  const collections = await getJson<{ outstandingAr: number }>(
    page,
    `/api/srs-kpis/kpis/collections?fechaDesde=${FROM}&fechaHasta=${TO}&idDealer=${DEALER}`,
  )
  const invoices = await getJson<{ results: Array<{ id: number; isBilled: number; checkNumber?: string }> }>(
    page,
    `/api/srs-kpis/billing/invoices?fechaDesde=${FROM}&fechaHasta=${TO}&idDealer=${DEALER}&types=&page=1&pageSize=50&checkNumber=${checkNumber}`,
  )
  return {
    openInvoices: cents(report.totals.total),
    outstanding: cents(collections.outstandingAr),
    invoicesWithCheck: invoices.results.filter((r) => r.checkNumber === checkNumber).map((r) => r.id),
    legacyBilled: scalar(`SELECT IS_STATEMENT_BILLED(${INVOICE});`),
  }
}

test('P4: borrar un cheque en PRO deja Invoices, Open Invoices y Collections como antes', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Does not depend on the screen size')
  test.setTimeout(300_000)
  TO = lastWorkDay()
  // El último domingo antes del último día con trabajo.
  AS_OF = addDays(TO, -(new Date(`${TO}T00:00:00Z`).getUTCDay() || 7))
  const invoice = mustHave(
    unpaidInvoices(DEALER, 2).filter((i) => i.to < AS_OF).sort((a, b) => a.to.localeCompare(b.to)),
    0,
    `unpaid work order invoice of dealer ${DEALER} before ${AS_OF}`,
  )
  INVOICE = invoice.id
  INVOICE_NRO = invoice.nro
  FROM = `${invoice.from.slice(0, 7)}-01`
  await login(page)
  const maxBilling = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM BILLING;'))
  const maxLog = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM LOG_CHANGE;'))
  const maxPending = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM PAY_STATUS_PENDING;'))
  const checkNumber = `66${String(Date.now()).slice(-7)}`

  try {
    const before = await readers(page, checkNumber)
    expect(before.invoicesWithCheck).toEqual([])
    expect(before.legacyBilled).toBe('0')
    const open = await getJson<{ results: Array<{ idStatement: number; open: number }> }>(
      page,
      `${API}/open-invoices?idDealer=${DEALER}&q=${INVOICE_NRO}&page=1&pageSize=50`,
    )
    const invoiceOpen = cents(open.results.find((r) => r.idStatement === INVOICE)!.open)
    expect(invoiceOpen).toBeGreaterThan(0)

    // Un cheque en PRO con la invoice entera.
    const started = await page.request.post(API, { data: { idDealer: DEALER, checkNumber, checkDate: TODAY, amount: invoiceOpen / 100, notes: null } })
    expect(started.status(), await started.text()).toBe(200)
    const id = ((await started.json()) as { id: number }).id
    const added = await page.request.post(`${API}/${id}/items`, { data: { add: [{ idStatement: INVOICE }] } })
    expect(added.status(), await added.text()).toBe(200)

    const during = await readers(page, checkNumber)
    expect(during).toEqual({
      openInvoices: before.openInvoices - invoiceOpen,
      outstanding: before.outstanding - invoiceOpen,
      invoicesWithCheck: [INVOICE],
      legacyBilled: '1',
    })

    // Delete en PRO: el cheque se apaga y sus filas se borran.
    const removed = await page.request.post(`${API}/${id}/delete`, { data: {} })
    expect(removed.status(), await removed.text()).toBe(200)
    expect(scalar(`SELECT estado FROM BILLING WHERE id = ${id};`)).toBe('0')
    expect(scalar(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing = ${id};`)).toBe('0')

    expect(await readers(page, checkNumber), 'after Delete, every screen is as before').toEqual(before)
  } finally {
    const created = query(`SELECT id FROM BILLING WHERE id > ${maxBilling};`, ['id']).map((r) => Number(r.id))
    if (created.length) {
      exec(
        `DELETE FROM BILLING_WO_REL WHERE id_billing IN (${ids(created)});
         DELETE FROM LOG_CHANGE WHERE id > ${maxLog} AND id_billing IN (${ids(created)});
         DELETE FROM BILLING WHERE id IN (${ids(created)});`,
      )
    }
    exec(
      `DELETE FROM PAY_STATUS_PENDING WHERE id > ${maxPending};
       REPLACE INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status, fecha)
         SELECT id, GET_STATEMENT_PAYMENT_STATUS(id), NOW() FROM INVOICE_STATEMENT WHERE id = ${INVOICE};`,
    )
  }
  expect(Number(scalar('SELECT COALESCE(MAX(id), 0) FROM BILLING;'))).toBe(maxBilling)
})
