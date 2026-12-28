/**
 * Billing › WO to be Billed (plans/plan-wo-to-be-billed-v0, T11, «e2e de la pantalla»), en 1280×800 y 375×812 (los dos
 * proyectos de playwright.config.ts), contra http://pro.srs.com local y la copia local de la base, con el usuario de
 * `.env.e2e.local` (Admin Company de Auto Wax).
 *
 * Datos de la copia (Auto Wax). Las WO pendientes se eligen al empezar (`pickData`), porque en PROD se facturan:
 * - El dealer principal: el último día en que uno tiene entre 4 y 12 WO pendientes, todas con precio y un solo servicio.
 * - Otro dealer con una WO dada de alta un día y Completed otro (el caso de la WO 4389862).
 * - North Fort Lauderdale Subaru (874): una WO con solo servicios en $0.
 * - El dealer con el auto de nombre más largo entre las pendientes, para mirar que nada se corte.
 * - TOPWO277, que está pagada.
 * - Mercedes-Benz of Cutler Bay (204): MBCW4685, alta el 08/26, en $0, con un servicio que pide RO#.
 * - Una WO de otra empresa (4416276, de la 232) para los 403.
 *
 * **No deja datos:** antes de empezar se guarda `estado`, `ro`, `po`, `approved` y las tres marcas de cada WO que se
 * toca; al terminar se devuelven, se borran sus líneas nuevas de `LOG_CHANGE` y las invoices que creó la corrida (la del
 * camino entero se borra además por Invoices, como lo haría una persona). La copia la comparten otras sesiones.
 */
import { expect, test, type Page } from '@playwright/test'
import {
  E2E_MISSING_USER,
  E2E_MISSING_USER_REASON,
  E2E_MISSING_USER_REPORTS,
  E2E_PASSWORD_REPORTS,
  E2E_USER_REPORTS,
  login,
  noHorizontalScroll,
  dealersCombo,
  filtersScope,
  openMobileMenuIfNeeded,
  pickDateRange,
  pickDealerAndRange,
  pickOneDealer,
} from './helpers'
import { NO_MARK, addDays, clearPending, deletedSnapshotsSql, exec, ids, lastWorkDay, mdy, mustHave, pendingMark, query, requireLocalDb, scalar, sqlText } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const ROUTE = '/billing/wo-to-be-billed'
const API = '/api/srs-kpis/billing'
const WO_PDF = '/api/srs/php/api/payroll/wo-pdf.php'

/** El dealer principal y su día. */
let MAIN = ''
let MAIN_ID = 0
let DAY_YMD = ''
let DAY = ''
/** Otro dealer: el de la WO que pasó a Completed después de su alta. */
let OTHER = ''
let OTHER_COMPLETED = ''
const SUBARU_ID = 874
const SUBARU = 'North Fort Lauderdale Subaru'
const MERCEDES = 'Mercedes-Benz of Cutler Bay'
let ZERO_DAY = ''
/** El dealer del auto de nombre más largo. */
let LONG = ''
let LONG_DAY = ''
let LONG_WO = ''

const NONE = { id: 0, nro: '' }
const WO = {
  one: NONE,
  two: NONE,
  three: NONE,
  four: NONE,
  billed: { id: 4302089, nro: 'TOPWO277' },
  completedLater: NONE,
  zero: NONE,
  roRequired: { id: 4294534, nro: 'MBCW4685' },
}
const FOREIGN_WO = 4416276
const FOREIGN_DEPARTMENT = 980
const FOREIGN_SERVICE = 13910
let TOUCHED: number[] = []
const COLUMNS = ['id', 'estado', 'ro', 'po', 'approved', 'ro_semi_req', 'po_semi_req', 'stock_semi_req']

test.describe.configure({ mode: 'serial' })

let snapshot: Array<Record<string, string | null>> = []
let maxStatement = NO_MARK
let maxLog = NO_MARK
let pendingAtStart = NO_MARK

/** Los datos de la corrida: WO pendientes de los últimos cuatro días con trabajo de la copia. */
function pickData() {
  const last = lastWorkDay()
  const pending = query(
    `SELECT t.id, t.nro, t.dealer, t.name, t.d, t.done, t.n, t.price, t.car FROM (
       SELECT i.id, i.full_nro AS nro, dp.id_dealer AS dealer, dr.dealer_name AS name, DATE_FORMAT(i.fecha_alta, '%Y-%m-%d') AS d,
              IF(i.id_workflow = 7, DATE_FORMAT(i.date_last_chg_workflow, '%Y-%m-%d'), NULL) AS done, COUNT(isr.id) AS n, SUM(isr.price) AS price,
              (SELECT CHAR_LENGTH(CONCAT_WS(' ', mk.sDescription, md.sDescription)) FROM CAR c JOIN vehicleMake mk ON mk.idMake = c.id_make
                 JOIN vehicleModel md ON md.idModel = c.id_model WHERE c.id = i.id_car) AS car
         FROM INVOICE i JOIN DEPARTMENT dp ON dp.id = i.id_department
         JOIN DEALER_REL dr ON dr.id_dealer_customer = dp.id_dealer AND dr.id_dealer_provider = 79 AND dr.estado = 1
         JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id
        WHERE i.id_dealer_provider = 79 AND i.estado = 1 AND i.wo_imported = 0 AND i.approved IS NULL
          AND i.fecha_alta >= '${addDays(last, -3)}' AND i.fecha_alta < '${addDays(last, 1)}'
        GROUP BY i.id) t
      WHERE WO_HAVE_INVOICE(t.id) = 0 ORDER BY t.d DESC, t.id;`,
    ['id', 'nro', 'dealer', 'name', 'd', 'done', 'n', 'price', 'car'],
  ).map((r) => ({
    id: Number(r.id), nro: String(r.nro), dealer: Number(r.dealer), name: String(r.name), day: String(r.d), done: r.done, services: Number(r.n),
    price: Number(r.price), car: Number(r.car),
  }))
  const byDay = new Map<string, typeof pending>()
  for (const w of pending) byDay.set(`${w.dealer}|${w.day}`, [...(byDay.get(`${w.dealer}|${w.day}`) ?? []), w])
  const groups = [...byDay.values()]
  // La lista pagina de a 25: con pocas WO por día, la que se busca está en la primera página.
  const later = mustHave(pending.filter((w) => w.price > 0 && w.done && w.done > w.day && w.done <= last), 0, 'pending work order completed after its day')
  const main = mustHave(
    groups.filter((g) => g.length >= 4 && g.length <= 12 && g.every((w) => w.price > 0 && w.services === 1) && g[0].dealer !== later.dealer),
    0,
    'dealer and day with 4 to 12 pending priced work orders',
  )
  const zero = mustHave(
    groups.filter((g) => g[0].dealer === SUBARU_ID && g.some((w) => w.price === 0)).sort((a, b) => a.length - b.length),
    0,
    `pending $0 work order of dealer ${SUBARU_ID}`,
  )
  const long = mustHave(
    groups.filter((g) => g.length <= 20).flat().filter((w) => w.price > 0).sort((a, b) => b.car - a.car),
    0,
    'pending work order with a car',
  )
  ;[MAIN, MAIN_ID, DAY_YMD, DAY] = [main[0].name, main[0].dealer, main[0].day, mdy(main[0].day)]
  ;[OTHER, OTHER_COMPLETED] = [later.name, mdy(String(later.done))]
  ZERO_DAY = mdy(zero[0].day)
  ;[LONG, LONG_DAY, LONG_WO] = [long.name, mdy(long.day), long.nro]
  const pick = ({ id, nro }: { id: number; nro: string }) => ({ id, nro })
  ;[WO.one, WO.two, WO.three, WO.four] = main.map(pick)
  WO.completedLater = pick(later)
  WO.zero = pick(mustHave(zero.filter((w) => w.price === 0), 0, 'pending $0 work order'))
  TOUCHED = Object.values(WO).map((w) => w.id)
}

/** Las invoices que tocan nuestras WO y se crearon en esta corrida. */
function createdStatements(): number[] {
  return query(
    `SELECT DISTINCT id_statement FROM INVOICE_STATEMENT_INV_REL WHERE id_statement > ${maxStatement} AND id_invoice IN (${ids(TOUCHED)});`,
    ['id'],
  ).map((r) => Number(r.id))
}

function purgeStatements() {
  const created = createdStatements()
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
  // Acá y no solo al final: después de borrarlas, `createdStatements()` ya no las encuentra.
  clearPending(pendingAtStart, { statements: created })
}

/** La invoice activa de una WO creada en esta corrida (o null). */
function activeInvoiceOf(idWo: number): { id: number; nro: string; type: number } | null {
  const [row] = query(
    `SELECT s.id, s.full_nro, s.statement_type FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
      WHERE r.id_invoice = ${Number(idWo)} AND s.estado = 1 AND s.id > ${maxStatement} ORDER BY s.id DESC LIMIT 1;`,
    ['id', 'nro', 'type'],
  )
  return row ? { id: Number(row.id), nro: String(row.nro), type: Number(row.type) } : null
}

test.beforeAll(() => {
  pickData()
  pendingAtStart = pendingMark()
  maxStatement = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM INVOICE_STATEMENT;'))
  maxLog = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM LOG_CHANGE;'))
  snapshot = query(`SELECT ${COLUMNS.join(', ')} FROM INVOICE WHERE id IN (${ids(TOUCHED)});`, COLUMNS)
  const pending = query(`SELECT id, estado, WO_HAVE_INVOICE(id) FROM INVOICE WHERE id IN (${ids(TOUCHED.filter((id) => id !== WO.billed.id))});`, [
    'id',
    'estado',
    'inv',
  ])
  for (const r of pending) {
    expect(`${r.id}: estado ${r.estado}, invoice ${r.inv}`).toBe(`${r.id}: estado 1, invoice 0`)
  }
})

test.afterAll(() => {
  if (!snapshot.length) return // sin datos elegidos no se escribió nada
  const statements = createdStatements()
  purgeStatements()
  const restore = snapshot
    .map(
      (r) =>
        `UPDATE INVOICE SET estado = ${Number(r.estado)}, ro = ${sqlText(r.ro)}, po = ${sqlText(r.po)}, approved = ${
          r.approved == null ? 'NULL' : Number(r.approved)
        }, ro_semi_req = ${Number(r.ro_semi_req)}, po_semi_req = ${Number(r.po_semi_req)}, stock_semi_req = ${Number(
          r.stock_semi_req,
        )} WHERE id = ${Number(r.id)};`,
    )
    .join('\n')
  exec(`${restore}\nDELETE FROM LOG_CHANGE WHERE id > ${maxLog} AND id_invoice IN (${ids(TOUCHED)});`)
  clearPending(pendingAtStart, { statements, workOrders: TOUCHED })
  const after = query(`SELECT ${COLUMNS.join(', ')} FROM INVOICE WHERE id IN (${ids(TOUCHED)});`, COLUMNS)
  expect(after).toEqual(snapshot)
})

// ------------------------------------------------------------------ ayudas de pantalla

const rowOf = (page: Page, nro: string) => page.locator('main tbody tr').filter({ hasText: nro })

/** Menú › Billing › WO to be Billed, sin pedir un documento nuevo. */
async function openFromMenu(page: Page) {
  await login(page)
  await page.goto('/billing/invoices')
  await expect(page.locator('main')).toBeVisible()
  let documents = 0
  page.on('request', (r) => {
    if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) documents += 1
  })
  const link = page.getByRole('link', { name: 'WO to be Billed', exact: true })
  await expect(async () => {
    await openMobileMenuIfNeeded(page)
    if (!(await link.isVisible().catch(() => false))) {
      const billing = page.getByRole('button', { name: /^Billing$/ })
      if ((await billing.getAttribute('aria-expanded')) === 'false') await billing.click()
    }
    await expect(link).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  await link.click()
  await page.waitForURL((url) => url.pathname === ROUTE)
  await expect(page.getByRole('heading', { name: 'Work Orders to be Billed' })).toBeVisible()
  expect(documents, 'the menu click requested a new document').toBe(0)
}

/** Abre el panel de filtros de la pantalla si está cerrado. */
async function openFilterPanel(page: Page) {
  const type = page.locator('#wo-filter-invoice-type')
  if (!(await type.isVisible().catch(() => false))) await page.locator('main').getByRole('button', { name: /^Filters/ }).click()
  await expect(type).toBeVisible()
}

async function chooseInvoiceType(page: Page, label: string) {
  await openFilterPanel(page)
  await page.locator('#wo-filter-invoice-type').click()
  await page.getByRole('option', { name: label }).click()
}

async function includeZero(page: Page) {
  await openFilterPanel(page)
  const sw = page.locator('#wo-filter-include-zero')
  if ((await sw.getAttribute('aria-checked')) !== 'true') await sw.click()
}

async function onlyCompleted(page: Page) {
  await openFilterPanel(page)
  const field = page.locator('main div.space-y-1').filter({ has: page.getByText('Status', { exact: true }) }).first()
  await field.getByRole('combobox').click()
  await page.getByRole('option', { name: 'Completed' }).click()
  await page.keyboard.press('Escape')
}

/** Una acción de la fila: el menú «⋯» (Actions) y el ítem, como en Invoices. */
async function rowAction(page: Page, nro: string, item: string) {
  await rowOf(page, nro).getByRole('button', { name: 'Actions', exact: true }).click()
  await page.getByRole('menuitem', { name: item }).click()
}

async function tick(page: Page, nro: string) {
  await rowOf(page, nro).getByRole('checkbox', { name: 'Select work order' }).check()
}

/**
 * La pestaña nueva que abre el clic recibe el PDF; la pantalla no descarga nada (descargar desde la pantalla es el
 * respaldo de la app cuando la pestaña no se pudo abrir). Chromium sin pantalla no tiene visor de PDF: ahí el PDF que
 * llega a la pestaña nueva se baja **en esa pestaña** y su URL queda en `about:blank`; con visor, la URL es el `blob:`.
 */
async function expectPdfTab(page: Page, click: () => Promise<void>) {
  const fromScreen: string[] = []
  const onDownload = (d: { suggestedFilename(): string }) => fromScreen.push(d.suggestedFilename())
  page.on('download', onDownload)
  try {
    const [tab] = await Promise.all([page.context().waitForEvent('page'), click()])
    let inTab: string | null = null
    tab.on('download', (d) => (inTab = d.suggestedFilename()))
    await expect
      .poll(() => (inTab ? `download ${inTab}` : tab.url()), { timeout: 60_000, message: 'the PDF reaches the new tab' })
      .toMatch(/^blob:|^download .*\.pdf$/)
    await tab.close()
    expect(fromScreen, 'the screen itself downloaded the PDF').toEqual([])
  } finally {
    page.off('download', onDownload)
  }
}

// ------------------------------------------------------------------ 1. el camino entero

test('el camino entero: generar dos WO tildadas, verlas en Invoices, borrar la invoice ahí y volver', async ({ page }) => {
  await openFromMenu(page)
  await pickDealerAndRange(page, MAIN, DAY)
  for (const w of [WO.one, WO.two, WO.three, WO.four]) await expect(rowOf(page, w.nro)).toBeVisible({ timeout: 60_000 })
  await chooseInvoiceType(page, 'Invoice Multi-Services')
  await tick(page, WO.one.nro)
  await tick(page, WO.two.nro)
  await page.getByRole('button', { name: 'Generate Invoice', exact: true }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByTestId('wo-generate-count')).toHaveText('2 work orders will be included in 1 invoice')
  await dialog.getByRole('button', { name: 'Generate Invoices' }).click()
  await expect(page.getByText('1 invoice created')).toBeVisible()
  await expect(rowOf(page, WO.one.nro)).toHaveCount(0)
  await expect(rowOf(page, WO.two.nro)).toHaveCount(0)
  await expect(rowOf(page, WO.three.nro)).toBeVisible()

  const invoice = activeInvoiceOf(WO.one.id)
  expect(invoice).not.toBeNull()
  expect(activeInvoiceOf(WO.two.id)?.id).toBe(invoice!.id)
  expect(invoice!.type).toBe(3)

  await page.getByRole('link', { name: 'View in Invoices' }).click()
  await page.waitForURL((url) => url.pathname === '/billing/invoices')
  const invoiceRow = page.locator('main tbody tr').filter({ hasText: invoice!.nro })
  await expect(invoiceRow).toBeVisible({ timeout: 60_000 })
  await invoiceRow.getByRole('button', { name: 'Actions', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete invoice' }).click()
  await page.getByRole('button', { name: 'Yes, deactivate it' }).click()
  await expect(page.getByText('Invoice deleted')).toBeVisible()

  await page.goBack()
  await page.waitForURL((url) => url.pathname === ROUTE)
  await expect(rowOf(page, WO.one.nro)).toBeVisible({ timeout: 60_000 })
  await expect(rowOf(page, WO.two.nro)).toBeVisible()
})

// ------------------------------------------------------------------ 2. cuenta = generado

test('cuenta = generado: con Approved = No, el número del diálogo es el de la lista y la invoice tiene esas WO', async ({ page }) => {
  // Las elegidas no tienen Approved: se marcan dos y se devuelven al terminar.
  exec(`UPDATE INVOICE SET approved = 0 WHERE id IN (${ids([WO.one.id, WO.two.id])});`)
  try {
    await login(page)
    await page.goto(ROUTE)
    await pickDealerAndRange(page, MAIN, DAY)
    await openFilterPanel(page)
    await page.getByTestId('wo-approved-filter').getByText('No', { exact: true }).click()
    await expect(rowOf(page, WO.one.nro)).toBeVisible({ timeout: 60_000 })
    await expect(page.locator('main tbody tr')).toHaveCount(2)
    await chooseInvoiceType(page, 'Invoice Multi-Services')
    // Cambiar el tipo no cambia la lista.
    await expect(page.locator('main tbody tr')).toHaveCount(2)
    await page.getByRole('button', { name: 'Generate Invoice', exact: true }).click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('wo-generate-count')).toHaveText('2 work orders will be included in 1 invoice')
    await dialog.getByRole('button', { name: 'Generate Invoices' }).click()
    await expect(page.getByText('1 invoice created')).toBeVisible()
    const invoice = activeInvoiceOf(WO.one.id)
    const wos = query(`SELECT DISTINCT id_invoice FROM INVOICE_STATEMENT_INV_REL WHERE id_statement = ${invoice!.id} ORDER BY id_invoice;`, ['id'])
    expect(wos.map((r) => Number(r.id))).toEqual([WO.one.id, WO.two.id])
  } finally {
    purgeStatements()
    exec(`UPDATE INVOICE SET approved = NULL WHERE id IN (${ids([WO.one.id, WO.two.id])});`)
  }
})

// ------------------------------------------------------------------ 3. individual y Print WO

test('individual: el PDF se abre en una pestaña nueva, la WO sale de la lista y Invoices la muestra como Individual', async ({ page }) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, MAIN, DAY)
  await expect(rowOf(page, WO.four.nro)).toBeVisible({ timeout: 60_000 })
  // Print WO también abre pestaña.
  await expectPdfTab(page, () => rowAction(page, WO.four.nro, 'Print WO'))

  await rowAction(page, WO.three.nro, 'Generate Individual Invoice')
  await expect(page.getByRole('alertdialog').getByText(`An invoice will be generated from work order #${WO.three.nro}.`)).toBeVisible()
  await expectPdfTab(page, () => page.getByRole('button', { name: 'Yes, invoice it' }).click())
  await expect(rowOf(page, WO.three.nro)).toHaveCount(0)
  const invoice = activeInvoiceOf(WO.three.id)
  expect(invoice?.type).toBe(1)
  await page.getByRole('link', { name: 'View in Invoices' }).click()
  await page.waitForURL((url) => url.pathname === '/billing/invoices')
  const invoiceRow = page.locator('main tbody tr').filter({ hasText: invoice!.nro })
  await expect(invoiceRow).toBeVisible({ timeout: 60_000 })
  await expect(invoiceRow).toContainText('Individual')
})

test('individual con Completed como único Status y alta anterior al rango: «View in Invoices» igual la muestra', async ({ page }) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, OTHER, OTHER_COMPLETED)
  await onlyCompleted(page)
  await expect(rowOf(page, WO.completedLater.nro)).toBeVisible({ timeout: 60_000 })
  await rowAction(page, WO.completedLater.nro, 'Generate Individual Invoice')
  await expectPdfTab(page, () => page.getByRole('button', { name: 'Yes, invoice it' }).click())
  const invoice = activeInvoiceOf(WO.completedLater.id)
  await page.getByRole('link', { name: 'View in Invoices' }).click()
  await page.waitForURL((url) => url.pathname === '/billing/invoices')
  await expect(page.locator('main tbody tr').filter({ hasText: invoice!.nro })).toBeVisible({ timeout: 60_000 })
})

test('individual de subtotal cero con «Include Zero Value»: «View in Invoices» la muestra', async ({ page }) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, SUBARU, ZERO_DAY)
  await includeZero(page)
  await expect(rowOf(page, WO.zero.nro)).toBeVisible({ timeout: 60_000 })
  await rowAction(page, WO.zero.nro, 'Generate Individual Invoice')
  await expectPdfTab(page, () => page.getByRole('button', { name: 'Yes, invoice it' }).click())
  const invoice = activeInvoiceOf(WO.zero.id)
  expect(invoice).not.toBeNull()
  await page.getByRole('link', { name: 'View in Invoices' }).click()
  await page.waitForURL((url) => url.pathname === '/billing/invoices')
  await expect(page.locator('main tbody tr').filter({ hasText: invoice!.nro })).toBeVisible({ timeout: 60_000 })
})

// ------------------------------------------------------------------ 4. RO# / PO#

test('RO# / PO#: edita y se ve; guardar lo mismo no suma Log; con RO# obligatorio, vacío marca el campo', async ({ page }) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, MAIN, DAY)
  const row = rowOf(page, WO.four.nro)
  await expect(row).toBeVisible({ timeout: 60_000 })
  await row.getByRole('button', { name: 'Edit RO#' }).click()
  const dialog = page.getByRole('dialog')
  await page.locator('#wo-ro-po-value').fill('e2e-ro1')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  await expect(row).toContainText('E2E-RO1')
  const logs = () => Number(scalar(`SELECT COUNT(*) FROM LOG_CHANGE WHERE id_invoice = ${WO.four.id};`))
  const before = logs()
  await row.getByRole('button', { name: 'Edit RO#' }).click()
  await page.locator('#wo-ro-po-value').fill('E2E-RO1')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog).toBeHidden()
  expect(logs()).toBe(before)

  await pickDealerAndRange(page, MERCEDES, '08/26/2026')
  await includeZero(page)
  const required = rowOf(page, WO.roRequired.nro)
  await expect(required).toBeVisible({ timeout: 60_000 })
  await required.getByRole('button', { name: 'Edit RO#' }).click()
  await page.locator('#wo-ro-po-value').fill('')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByText('RO# is required for this work order')).toBeVisible()
  await expect(page.locator('#wo-ro-po-value')).toBeFocused()
  await expect(page.locator('#wo-ro-po-value')).toBeInViewport({ ratio: 1 })
  await dialog.getByRole('button', { name: 'Cancel' }).click()
})

// ------------------------------------------------------------------ 5. eliminar

test('eliminar una y varias; una WO pagada responde «is billed!» y no se elimina', async ({ page }) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, MAIN, DAY)
  await expect(rowOf(page, WO.four.nro)).toBeVisible({ timeout: 60_000 })
  await rowAction(page, WO.four.nro, 'Delete WO')
  await expect(page.getByRole('alertdialog').getByText(`WO# ${WO.four.nro} will be deleted.`)).toBeVisible()
  await page.getByRole('button', { name: 'Yes, delete it' }).click()
  await expect(page.getByText(`WO# ${WO.four.nro} deleted`)).toBeVisible()
  await expect(rowOf(page, WO.four.nro)).toHaveCount(0)

  await tick(page, WO.one.nro)
  await tick(page, WO.two.nro)
  await page.getByRole('button', { name: 'Delete selected (2)' }).click()
  await expect(page.getByRole('alertdialog').getByText('2 work orders will be deleted.')).toBeVisible()
  await page.getByRole('button', { name: 'Yes, delete it' }).click()
  await expect(page.getByText('2 work orders deleted')).toBeVisible()
  await expect(rowOf(page, WO.one.nro)).toHaveCount(0)
  await expect(rowOf(page, WO.two.nro)).toHaveCount(0)
  expect(scalar(`SELECT GROUP_CONCAT(estado ORDER BY id) FROM INVOICE WHERE id IN (${ids([WO.one.id, WO.two.id, WO.four.id])});`)).toBe('0,0,0')

  const billed = await page.request.post(`${API}/work-orders/delete`, { data: { ids: [WO.billed.id], bulk: true } })
  expect(billed.status()).toBe(200)
  expect(await billed.json()).toEqual({ deleted: [], failed: [{ id: WO.billed.id, fullNro: WO.billed.nro, reason: `WO ${WO.billed.nro} is billed!` }] })
  expect(scalar(`SELECT estado FROM INVOICE WHERE id = ${WO.billed.id};`)).toBe('1')
  // Las tres vuelven para las pruebas que siguen (afterAll igual devuelve todo).
  exec(`UPDATE INVOICE SET estado = 1 WHERE id IN (${ids([WO.one.id, WO.two.id, WO.four.id])});`)
})

// ------------------------------------------------------------------ 6. permisos por API

/**
 * El 403 de las APIs de payroll en PHP: como todas (`invoice-statement-pdf.php`), contestan 200 con
 * `{"status":"fail","error":{"code":"403",…}}` (`ErrorManager`), y el proxy `/api/srs` lo pasa igual. Devuelve el código del cuerpo
 * (o el HTTP si no es 200) y comprueba que no llegó un PDF.
 */
async function phpStatus(p: Promise<{ status(): number; headers(): Record<string, string>; text(): Promise<string> }>): Promise<number> {
  const res = await p
  expect(res.headers()['content-type'] ?? '', 'no PDF').not.toContain('pdf')
  if (res.status() !== 200) return res.status()
  const body = JSON.parse(await res.text()) as { status?: string; error?: { code?: string } }
  return body.status === 'fail' ? Number(body.error?.code) : 200
}

const qs = () => new URLSearchParams({ idDealer: String(MAIN_ID), dateFrom: DAY_YMD, dateTo: DAY_YMD }).toString()

test('una WO o un servicio de otra empresa: 403 en la individual, RO# / PO#, el PDF y el generar; eliminar la deja en failed sin número', async ({ page }) => {
  await login(page)
  const statementsBefore = createdStatements()
  const statusOf = async (p: Promise<{ status(): number }>) => (await p).status()
  expect(await statusOf(page.request.post(`${API}/wo-to-be-billed/${FOREIGN_WO}/individual`, { data: { includeZero: false } }))).toBe(403)
  expect(await statusOf(page.request.put(`${API}/work-orders/${FOREIGN_WO}/ro-po`, { data: { field: 'ro', value: 'X' } }))).toBe(403)
  expect(await phpStatus(page.request.post(WO_PDF, { data: { idInvoice: FOREIGN_WO } }))).toBe(403)
  const body = { idDealer: MAIN_ID, dateFrom: DAY_YMD, dateTo: DAY_YMD, invoiceType: 3 }
  expect(await statusOf(page.request.post(`${API}/wo-to-be-billed/generate`, { data: { ...body, departments: [FOREIGN_DEPARTMENT], services: [FOREIGN_SERVICE] } }))).toBe(403)
  const del = await page.request.post(`${API}/work-orders/delete`, { data: { ids: [FOREIGN_WO], bulk: true } })
  expect(del.status()).toBe(200)
  expect(await del.json()).toEqual({ deleted: [], failed: [{ id: FOREIGN_WO, reason: 'Forbidden' }] })
  expect(scalar(`SELECT estado FROM INVOICE WHERE id = ${FOREIGN_WO};`)).toBe('1')
  expect(createdStatements(), 'no invoice created').toEqual(statementsBefore)
})

test('sin «Invoices > Create Invoice»: todas las rutas nuevas responden 403 (también wo-pdf.php)', async ({ browser }) => {
  test.skip(E2E_MISSING_USER_REPORTS, 'Set E2E_USER_REPORTS / E2E_PASSWORD_REPORTS (a user without Create Invoice)')
  expect(
    scalar(`SELECT COUNT(*) FROM usuarios WHERE login = ${sqlText(E2E_USER_REPORTS)} AND estado = 1;`),
    'E2E_USER_REPORTS is not in the local copy: create it with plans/plan-reunion-juan-18-11/usuario-e2e-reportes.php',
  ).toBe('1')
  const context = await browser.newContext({ baseURL: test.info().project.use.baseURL })
  const page = await context.newPage()
  try {
    await login(page, E2E_USER_REPORTS, E2E_PASSWORD_REPORTS)
    const body = { idDealer: MAIN_ID, dateFrom: DAY_YMD, dateTo: DAY_YMD, invoiceType: 3 }
    const calls: Array<[string, () => Promise<{ status(): number }>]> = [
      ['list', () => page.request.get(`${API}/wo-to-be-billed?${qs()}&page=1&pageSize=25`)],
      ['summary', () => page.request.get(`${API}/wo-to-be-billed/summary?${qs()}`)],
      ['config', () => page.request.get(`${API}/wo-to-be-billed/config?idDealer=${MAIN_ID}`)],
      ['preview', () => page.request.post(`${API}/wo-to-be-billed/preview`, { data: body })],
      ['generate', () => page.request.post(`${API}/wo-to-be-billed/generate`, { data: body })],
      ['individual', () => page.request.post(`${API}/wo-to-be-billed/${WO.three.id}/individual`, { data: {} })],
      ['delete', () => page.request.post(`${API}/work-orders/delete`, { data: { ids: [WO.three.id], bulk: true } })],
      ['ro-po', () => page.request.put(`${API}/work-orders/${WO.three.id}/ro-po`, { data: { field: 'ro', value: 'X' } })],
    ]
    for (const [name, call] of calls) expect([name, (await call()).status()]).toEqual([name, 403])
    expect(await phpStatus(page.request.post(WO_PDF, { data: { idInvoice: WO.three.id } }))).toBe(403)
    expect(scalar(`SELECT estado FROM INVOICE WHERE id = ${WO.three.id};`)).toBe('1')
  } finally {
    await context.close()
  }
})

// ------------------------------------------------------------------ 7, 8 y 9: celular, doble clic, quieta

test('celular y compu: sin scroll horizontal, la tabla sin columnas fijas en celular y la pantalla quieta cuando no pasa nada', async ({
  page,
  isMobile,
}) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, MAIN, DAY)
  await expect(rowOf(page, WO.one.nro)).toBeVisible({ timeout: 60_000 })
  await noHorizontalScroll(page)
  if (isMobile) {
    const pinned = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('main table td, main table th')].filter((c) => {
        const s = getComputedStyle(c)
        return s.position === 'sticky' && (s.left !== 'auto' || s.right !== 'auto')
      }).length,
    )
    expect(pinned, 'no pinned column on a phone').toBe(0)
  }
  // Nada cortado con «…», tampoco en compu (24/11/2026: la columna VIN cortaba «2021 / Lincoln / Aviator Black L…»
  // con media pantalla libre). Se mira el auto pendiente de nombre más largo.
  await pickDealerAndRange(page, LONG, LONG_DAY)
  await expect(rowOf(page, LONG_WO).first()).toBeVisible({ timeout: 60_000 })
  const cut = await page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('main table td, main table td *')]
      .filter((el) => {
        if (el.clientWidth === 0) return false
        const st = getComputedStyle(el)
        return (st.textOverflow === 'ellipsis' || st.overflow === 'hidden') && el.scrollWidth > el.clientWidth + 1
      })
      .map((el) => (el.textContent ?? '').trim().slice(0, 40)),
  )
  expect(cut, 'nothing cut with «…»').toEqual([])
  await noHorizontalScroll(page)
  // Quieta: sin mutaciones del DOM durante 2 s (el bucle de renders de T10 hacía miles).
  const mutations = await page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        let n = 0
        const obs = new MutationObserver((list) => (n += list.length))
        obs.observe(document.querySelector('main') ?? document.body, { subtree: true, childList: true, attributes: true, characterData: true })
        setTimeout(() => {
          obs.disconnect()
          resolve(n)
        }, 2_000)
      }),
  )
  expect(mutations).toBe(0)
})

test('filtros: «Clear all» limpia todo de una vez, otro dealer arranca sin departments y «Clear» del calendario deja toda la historia (R8, R9)', async ({
  page,
}) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, MAIN, DAY)
  await expect(rowOf(page, WO.one.nro)).toBeVisible({ timeout: 60_000 })
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes(`${API}/wo-to-be-billed?`)) requests.push(r.url())
  })
  const chips = page.locator('main').getByRole('button', { name: /^Clear (?!all$|search$)/ })

  // R8: tipo + Approved = No, «Clear all» → ningún chip.
  await chooseInvoiceType(page, 'Invoice Multi-Services')
  await page.getByTestId('wo-approved-filter').getByText('No', { exact: true }).click()
  await expect(chips).toHaveCount(2)
  await page.locator('main').getByRole('button', { name: 'Clear all' }).click()
  await expect(chips).toHaveCount(0)
  await expect(page.locator('#wo-filter-invoice-type')).toContainText('Select Type')

  // R9: un department del dealer principal y después otro dealer: el pedido nuevo no lleva ese department.
  await chooseInvoiceType(page, 'Invoice Multi-Services')
  const dept = page.locator('main div.space-y-1').filter({ has: page.getByText('Department', { exact: true }) }).first()
  await dept.getByRole('combobox').click()
  await page.getByRole('option').first().click()
  await expect(page.locator('main').getByRole('button', { name: /^Clear Department/ })).toHaveCount(1)
  requests.length = 0
  await pickDealerAndRange(page, SUBARU, DAY)
  await expect.poll(() => requests.length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect(requests.every((u) => !new URL(u).searchParams.has('departments')), requests.join('\n')).toBe(true)
  await expect(page.locator('main').getByRole('button', { name: /^Clear Department/ })).toHaveCount(0)
  await expect(page.locator('main').getByText(/^work orders$|No work orders to be billed/).first()).toBeVisible({ timeout: 60_000 })
  await expect(page.locator('main').getByText('Select one dealer to see its work orders')).toHaveCount(0)

  // «Clear» del calendario deja la pantalla sin rango: toda la historia del dealer (como legacy al entrar).
  const { scope, apply } = await filtersScope(page)
  requests.length = 0
  await scope.getByRole('button', { name: /\d{2}\/\d{2}\/\d{4}/ }).first().click()
  await page.locator('[data-slot="popover-content"]').last().getByRole('button', { name: 'Clear', exact: true }).click()
  await apply()
  await expect.poll(() => requests.length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect(requests.every((u) => !new URL(u).searchParams.has('dateFrom')), requests.join('\n')).toBe(true)
  await expect(page.locator('main').getByText(/^work orders$|No work orders to be billed|records/).first()).toBeVisible()
})

/** Lo que recuerda la pantalla (`lib/filters/wo-header-memory.ts`) y el dealer de las otras pantallas, borrados. */
async function freshHeader(page: Page) {
  await page.context().clearCookies({ name: 'payroll_selected_dealers' })
  await page.evaluate(() => window.localStorage.removeItem('srs.woToBeBilled.header'))
}

test('encabezado: al entrar sin dealer ni fecha; el combo es de a uno; sin fecha trae toda la historia y «Generate Invoice» pide la fecha; vuelve con lo elegido y a los 30 minutos limpio', async ({
  page,
}) => {
  await login(page)
  await freshHeader(page)
  await page.goto(ROUTE)
  await expect(page.locator('main').getByText('Select one dealer to see its work orders')).toBeVisible({ timeout: 60_000 })
  let header = await filtersScope(page)
  await expect(dealersCombo(header.scope)).toHaveText('Dealers')
  await expect(header.scope.getByRole('button', { name: 'Select dates' }).first()).toBeVisible()

  // De a uno: sin «All Dealers» ni casillas; elegir cierra y deja solo ese.
  await dealersCombo(header.scope).click()
  const popover = page.locator('[data-slot="popover-content"]')
  await expect(popover.locator('[cmdk-input]')).toBeVisible()
  await expect(popover.getByText('All Dealers', { exact: true })).toHaveCount(0)
  await expect(popover.locator('[role="checkbox"]')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await header.apply()

  // Solo el dealer: la lista sale sin fechas y con las WO de antes del rango de las otras pruebas.
  const requests: string[] = []
  page.on('request', (r) => {
    if (r.url().includes(`${API}/wo-to-be-billed?`)) requests.push(r.url())
  })
  await pickOneDealer(page, MAIN)
  await expect.poll(() => requests.length, { timeout: 30_000 }).toBeGreaterThan(0)
  expect(new URL(requests[requests.length - 1]).searchParams.has('dateFrom')).toBe(false)
  await expect(page.locator('main tbody tr').first()).toBeVisible({ timeout: 60_000 })

  // «Generate Invoice» sin fecha: el aviso y el calendario abierto; no sale ningún pedido de generar.
  const generates: string[] = []
  page.on('request', (r) => {
    if (r.url().includes('/wo-to-be-billed/generate') || r.url().includes('/wo-to-be-billed/preview')) generates.push(r.url())
  })
  await page.getByRole('button', { name: 'Generate Invoice', exact: true }).click()
  await expect(page.getByText('Select a date range to generate invoices')).toBeVisible()
  const calendarApply = page.locator('[data-slot="popover-content"]').last().getByRole('button', { name: 'Apply', exact: true })
  await expect(calendarApply).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(calendarApply).toHaveCount(0)
  expect(generates).toEqual([])

  // Con dealer y rango, se va a otra pantalla y se vuelve: siguen los dos. En celular la hoja de filtros quedó abierta
  // (el aviso lleva al calendario): la fecha se elige ahí.
  const sheet = page.getByRole('dialog', { name: 'Filters' })
  header = (await sheet.isVisible())
    ? {
        scope: sheet,
        apply: async () => {
          await sheet.getByRole('button', { name: 'Apply', exact: true }).click()
          await expect(sheet).toBeHidden()
        },
      }
    : await filtersScope(page)
  await pickDateRange(page, header.scope, DAY)
  await header.apply()
  await page.goto('/billing/invoices')
  await expect(page.locator('main h1')).toBeVisible({ timeout: 60_000 })
  await page.goto(ROUTE)
  header = await filtersScope(page)
  await expect(dealersCombo(header.scope)).toContainText(MAIN)
  await expect(header.scope.getByRole('button', { name: `${DAY} – ${DAY}` }).first()).toBeVisible()
  await header.apply()

  // 30 minutos o más desde la última vez: limpio.
  await page.goto('/billing/invoices')
  await expect(page.locator('main h1')).toBeVisible({ timeout: 60_000 })
  await page.evaluate(() => {
    const key = 'srs.woToBeBilled.header'
    const m = JSON.parse(window.localStorage.getItem(key) ?? '{}')
    window.localStorage.setItem(key, JSON.stringify({ ...m, at: Date.now() - 31 * 60 * 1000 }))
  })
  await page.goto(ROUTE)
  header = await filtersScope(page)
  await expect(dealersCombo(header.scope)).toHaveText('Dealers')
  await expect(header.scope.getByRole('button', { name: 'Select dates' }).first()).toBeVisible()
  await header.apply()
})

test('encabezado: si la otra pantalla tiene un solo dealer, entra con ese (le gana a lo recordado)', async ({ page }) => {
  await login(page)
  await freshHeader(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, MAIN, DAY)
  await page.goto('/billing/invoices')
  await pickOneDealer(page, OTHER)
  await page.goto(ROUTE)
  const header = await filtersScope(page)
  await expect(dealersCombo(header.scope)).toContainText(OTHER)
  // El rango recordado sigue (hace menos de 30 minutos).
  await expect(header.scope.getByRole('button', { name: `${DAY} – ${DAY}` }).first()).toBeVisible()
  await header.apply()
})

test('doble clic en «Generate Invoices» con la respuesta demorada manda un solo pedido', async ({ page }) => {
  await login(page)
  await page.goto(ROUTE)
  await pickDealerAndRange(page, MAIN, DAY)
  await expect(rowOf(page, WO.one.nro)).toBeVisible({ timeout: 60_000 })
  await chooseInvoiceType(page, 'Invoice Multi-Services')
  await tick(page, WO.one.nro)
  const statementsBefore = createdStatements().length
  let generates = 0
  await page.route(`**${API}/wo-to-be-billed/generate`, async (route) => {
    generates += 1
    await new Promise((r) => setTimeout(r, 1_500))
    await route.continue()
  })
  await page.getByRole('button', { name: 'Generate Invoice', exact: true }).click()
  const confirm = page.getByRole('dialog').getByRole('button', { name: 'Generate Invoices' })
  await expect(page.getByRole('dialog').getByTestId('wo-generate-count')).toHaveText('1 work order will be included in 1 invoice')
  await confirm.dblclick()
  await expect(page.getByText('1 invoice created')).toBeVisible({ timeout: 30_000 })
  expect(generates).toBe(1)
  expect(createdStatements(), 'exactly one invoice more').toHaveLength(statementsBefore + 1)
})
