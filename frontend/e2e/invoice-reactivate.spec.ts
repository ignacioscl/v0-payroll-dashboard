/**
 * Billing › Invoices: Reactivate invoice (plans/plan-reactivar-invoice, T4), en compu y celular (los dos proyectos de
 * playwright.config.ts), contra http://pro.srs.com local y su copia local de la base, con el usuario de `.env.e2e.local`
 * (Admin Company de Auto Wax). La misma base que usan el Nest y el PHP (`local-db.ts`).
 *
 * Datos: LF15453, WO pendiente de Lorenzo Ford of Homestead del 12/04/2026, con un solo servicio de $95.00; y NPH910, Generic
 * eliminada con la NPH909 activa por lo mismo. **No deja datos:** borra las invoices que creó, con su foto y su Log, y devuelve
 * el precio de la WO.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  E2E_MISSING_USER,
  E2E_MISSING_USER_REASON,
  E2E_MISSING_USER_REPORTS,
  E2E_PASSWORD_REPORTS,
  E2E_USER_REPORTS,
  filtersScope,
  login,
  noHorizontalScroll,
  pickDateRange,
  pickDealerAndRange,
  setAllDealers,
} from './helpers'
import { NO_MARK, clearPending, deletedSnapshotsSql, exec, ids, pendingMark, query, requireLocalDb, scalar, sqlText } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const API = '/api/srs-kpis/billing'
const PROVIDER = 79
const DEALER = 'Lorenzo Ford of Homestead'
const DAY = '12/04/2026'
const WO = { id: 4457912, nro: 'LF15453' }
const PRICE = '95.00'
const NPH910 = { id: 613908, nro: 'NPH910', same: 'NPH909', dealer: 'Napleton North Palm Hyundai' }
/** `ROL_ACCION`: Invoices (entrar al módulo) y Invoices > Reactivate Invoice. */
const INVOICES_MODULE = 15
const REACTIVATE = 157

test.describe.configure({ mode: 'serial' })

let maxStatement = NO_MARK
let maxLog = NO_MARK
let pending = NO_MARK
/** La WO estaba como dice el encabezado: solo entonces la limpieza la toca. */
let ready = false

const setPrice = (value: string) => exec(`UPDATE INVOICE_SERVICE_REL SET price = ${Number(value)} WHERE id_invoice = ${WO.id};`)
const estado = (id: number) => scalar(`SELECT estado FROM INVOICE_STATEMENT WHERE id = ${Number(id)};`)

function invoicesOfWo(): Array<{ id: number; nro: string }> {
  return query(
    `SELECT DISTINCT s.id, s.full_nro FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
      WHERE r.id_invoice = ${WO.id} AND s.id > ${maxStatement} ORDER BY s.id;`,
    ['id', 'nro'],
  ).map((r) => ({ id: Number(r.id), nro: String(r.nro) }))
}

function purge() {
  const created = invoicesOfWo().map((i) => i.id)
  if (created.length) {
    const list = ids(created)
    exec(
      `${deletedSnapshotsSql(created)}
       DELETE FROM LOG_CHANGE WHERE id_invoice_statement IN (${list});
       DELETE FROM INVOICE_STATEMENT_SEL_SER_REL WHERE id_statement IN (${list});
       DELETE FROM INVOICE_STATEMENT_INV_REL WHERE id_statement IN (${list});
       DELETE FROM INVOICE_STATEMENT_PAY_STATUS WHERE id_statement IN (${list});
       DELETE FROM INVOICE_STATEMENT WHERE id IN (${list});`,
    )
  }
  setPrice(PRICE)
  exec(`DELETE FROM LOG_CHANGE WHERE id > ${maxLog} AND id_invoice = ${WO.id};`)
  clearPending(pending, { statements: created, workOrders: [WO.id] })
}

test.beforeAll(() => {
  pending = pendingMark()
  maxStatement = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM INVOICE_STATEMENT;'))
  maxLog = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM LOG_CHANGE;'))
  // La WO tiene que estar como dice el encabezado; si otra sesión la usó, se avisa claro.
  expect(
    scalar(`SELECT CONCAT_WS(' ', i.full_nro, i.estado, WO_HAVE_INVOICE(i.id), GROUP_CONCAT(isr.price)) FROM INVOICE i JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id WHERE i.id = ${WO.id};`),
  ).toBe(`${WO.nro} 1 0 ${PRICE}`)
  ready = true
})

test.afterAll(() => {
  if (!ready) return
  purge()
  expect(invoicesOfWo()).toEqual([])
  expect(scalar(`SELECT price FROM INVOICE_SERVICE_REL WHERE id_invoice = ${WO.id};`)).toBe(PRICE)
})

// ------------------------------------------------------------------ ayudas de pantalla

const rowOf = (page: Page, nro: string) => page.locator('main tbody tr').filter({ hasText: nro })
const dialogOf = (page: Page) => page.getByRole('dialog').filter({ has: page.getByText(/reactivate/i) })

/** Busca por número: así aparece también una eliminada (§1.6). */
async function searchInvoice(page: Page, nro: string) {
  const input = page.locator('#invoice-nro-search')
  if (!(await input.isVisible().catch(() => false))) await page.locator('main').getByRole('button', { name: /^Filters/ }).first().click()
  await input.fill(nro)
  await expect(rowOf(page, nro)).toBeVisible({ timeout: 60_000 })
}

async function rowAction(page: Page, nro: string, item: string) {
  // Con el menú anterior todavía cerrándose, el toque lo cierra en vez de abrirlo.
  await expect(page.getByRole('menu')).toHaveCount(0)
  // La búsqueda redibuja la fila cuando llega el resultado, y eso cierra un menú recién abierto: se vuelve a abrir.
  const option = page.getByRole('menuitem', { name: item })
  await expect(async () => {
    if (!(await option.isVisible())) await rowOf(page, nro).getByRole('button', { name: 'Actions', exact: true }).click({ timeout: 2_000 })
    await option.click({ timeout: 2_000 })
  }).toPass({ timeout: 30_000 })
}

async function openReactivate(page: Page, nro: string): Promise<Locator> {
  await rowAction(page, nro, 'Reactivate invoice')
  const dialog = dialogOf(page)
  await expect(dialog).toBeVisible()
  await expect(dialog.locator('[aria-busy="true"]')).toHaveCount(0)
  return dialog
}

async function deleteFromList(page: Page, nro: string) {
  await rowAction(page, nro, 'Delete invoice')
  await page.getByRole('button', { name: 'Yes, deactivate it' }).click()
  await expect(page.getByText('Invoice deleted').first()).toBeVisible()
  await expect(rowOf(page, nro)).toContainText('Deleted')
}

const generateIndividual = async (page: Page) => {
  const res = await page.request.post(`${API}/wo-to-be-billed/${WO.id}/individual`, { data: { includeZero: false } })
  expect(res.ok(), await res.text()).toBe(true)
}

// ------------------------------------------------------------------ 1. el camino entero

test('eliminar, buscarla por número, reactivarla; si la WO se facturó de nuevo, frena', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  await generateIndividual(page)
  const [first] = invoicesOfWo()

  await page.goto('/billing/invoices')
  await pickDealerAndRange(page, DEALER, DAY)
  await searchInvoice(page, first.nro)
  await rowOf(page, first.nro).getByRole('button', { name: 'Actions', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Reactivate invoice' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await deleteFromList(page, first.nro)
  expect(estado(first.id)).toBe('0')

  // Idéntica: ni avisos ni tabla. El foco arranca en Cancel.
  let dialog = await openReactivate(page, first.nro)
  await expect(dialog).toContainText(`Invoice ${first.nro} will be active again, with the same number and a total of $${PRICE}.`)
  await expect(dialog.getByRole('table')).toHaveCount(0)
  await expect(dialog.getByRole('alert')).toHaveCount(0)
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused()
  await noHorizontalScroll(page)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  await expect(dialog).toBeHidden()

  // $1 más: se ve el precio y el total, antes y ahora, y quién editó la WO.
  setPrice('96.00')
  exec(
    `INSERT INTO LOG_CHANGE (id_invoice, id_autor, desc_cambio, fecha)
     SELECT ${WO.id}, id_autor, 'Status: Completed', fecha + INTERVAL 1 MINUTE FROM LOG_CHANGE
      WHERE id_invoice_statement = ${first.id} AND desc_cambio = 'Invoice deleted' ORDER BY id DESC LIMIT 1;`,
  )
  dialog = await openReactivate(page, first.nro)
  await expect(dialog).toContainText('This changed since the invoice was deleted:')
  for (const text of ['Price', 'Total']) await expect(dialog.getByRole('table')).toContainText(text)
  await expect(dialog.getByText('$95.00', { exact: true })).toHaveCount(2)
  await expect(dialog.getByText(/^Last edited \d{2}\/\d{2}\/\d{4} \d{1,2}:\d{2} [AP]M by \S/)).toHaveCount(1)
  await expect(dialog.getByText('$96.00', { exact: true })).toHaveCount(2)

  // Cambia con el cuadro abierto: no se reactiva, muestra lo nuevo y pide confirmar otra vez.
  setPrice('97.00')
  await dialog.getByRole('button', { name: 'Yes, reactivate' }).click()
  await expect(dialog).toContainText('Something changed while this was open. Check it again before you confirm.')
  await expect(dialog.getByText('$97.00', { exact: true })).toHaveCount(2)
  expect(estado(first.id)).toBe('0')
  await dialog.getByRole('button', { name: 'Yes, reactivate' }).click()
  await expect(page.getByText(`Invoice ${first.nro} reactivated`)).toBeVisible()
  await expect(dialog).toBeHidden()
  await expect(rowOf(page, first.nro)).not.toContainText('Deleted')
  await expect(rowOf(page, first.nro)).toContainText('$97.00')
  expect(estado(first.id)).toBe('1')
  expect(
    scalar(`SELECT GROUP_CONCAT(desc_cambio ORDER BY id SEPARATOR ' | ') FROM LOG_CHANGE WHERE id_invoice_statement = ${first.id} AND desc_cambio IN ('Invoice deleted', 'Invoice reactivated');`),
  ).toBe('Invoice deleted | Invoice reactivated')
  await rowAction(page, first.nro, 'View log')
  // Lo último, primero.
  await expect(page.getByRole('dialog')).toContainText(/Invoice reactivated[\s\S]*Invoice deleted/)
  // Y la reactivación dice qué cambió: el precio y el total, antes y después.
  await expect(page.getByRole('dialog')).toContainText('This changed since the invoice was deleted:')
  await expect(page.getByRole('dialog').getByText('$95.00', { exact: true })).toHaveCount(2)
  await expect(page.getByRole('dialog').getByText('$97.00', { exact: true })).toHaveCount(2)
  // «Now» se ve entera, también en celular.
  const cut = await page.getByRole('dialog').getByRole('table').evaluate((table) => {
    const right = table.getBoundingClientRect().right
    for (let el = table.parentElement; el; el = el.parentElement) {
      // El primero que recorta de costado es la caja de la tabla.
      if (getComputedStyle(el).overflowX !== 'visible') return right - el.getBoundingClientRect().right
    }
    return 0
  })
  expect(cut).toBeLessThanOrEqual(1)
  await noHorizontalScroll(page)
  await page.keyboard.press('Escape')

  // Se elimina otra vez y la WO se factura de nuevo: la primera ya no se puede reactivar.
  await deleteFromList(page, first.nro)
  await generateIndividual(page)
  const second = invoicesOfWo().at(-1)!
  expect(second.id).not.toBe(first.id)
  dialog = await openReactivate(page, first.nro)
  const title = dialog.getByRole('heading', { name: "This invoice can't be reactivated" })
  await expect(title).toHaveClass(/text-destructive/)
  await expect(dialog.getByText(`Invoice #${first.nro}`, { exact: true })).toBeVisible()
  await expect(dialog.getByRole('table')).toContainText(WO.nro)
  await expect(dialog.getByRole('table')).toContainText(second.nro)
  await expect(dialog.getByRole('button', { name: 'Yes, reactivate' })).toHaveCount(0)
  await noHorizontalScroll(page)
  const { revision } = (await (await page.request.get(`${API}/invoices/${first.id}/reactivation`)).json()) as { revision: string }
  const post = await page.request.post(`${API}/invoices/${first.id}/reactivate`, { data: { revision } })
  expect(post.status()).toBe(409)
  expect(await post.json()).toMatchObject({ code: 'ALREADY_INVOICED' })
  expect(estado(first.id)).toBe('0')
})

// ------------------------------------------------------------------ 2. otra Generic igual

test('NPH910: avisa que la NPH909 tiene las mismas fechas y el mismo total', async ({ page }) => {
  await login(page)
  await page.goto('/billing/invoices')
  await pickDealerAndRange(page, NPH910.dealer, '11/01/2026', '11/30/2026')
  await searchInvoice(page, NPH910.nro)
  const dialog = await openReactivate(page, NPH910.nro)
  await expect(dialog.getByRole('alert')).toContainText(NPH910.same)
  await dialog.getByRole('button', { name: 'Cancel' }).click()
  expect(estado(NPH910.id)).toBe('0')
})

// ------------------------------------------------------------------ TTK con las horas corregidas

test('TTK con horas corregidas: no se puede, dice los dos totales y muestra qué cambió', async ({ page }) => {
  // Respuesta armada: en la copia las únicas así son la TMI2178 y la TMI2179, y se tapan entre ellas. El freno se prueba en el
  // servidor (`invoice-reactivation-integration.spec.ts`).
  await page.route(`**${API}/invoices/${NPH910.id}/reactivation`, async (route) => {
    const review = (await (await route.fetch()).json()) as Record<string, unknown>
    const change = (kind: string, before: string, now: string) => ({
      item: 'Erik Chapman Perez · 11/08/2026', change: kind, before, now, edited: { at: '2026-11-09 13:02:22', by: 'Raul Fernandez' },
    })
    await route.fulfill({
      json: {
        ...review, statementType: 5, total: 1131.03, canReactivate: false, reason: 'PUNCHES_CORRECTED', sameGenerics: [],
        changedPunches: { count: 2, saved: 1131.03, today: 1368.63 },
        differences: [change('PUNCH_IN', '08:30:59 AM', '08:30:00 AM'), change('PUNCH_OUT', '12:07:06 PM', '04:30:00 PM')],
      },
    })
  })
  await login(page)
  await page.goto('/billing/invoices')
  await pickDealerAndRange(page, NPH910.dealer, '11/01/2026', '11/30/2026')
  await searchInvoice(page, NPH910.nro)
  const dialog = await openReactivate(page, NPH910.nro)
  await expect(dialog.getByRole('heading', { name: "This invoice can't be reactivated" })).toBeVisible()
  await expect(dialog).toContainText("it can't come back with its old total, $1,131.03. To bill the new total, $1,368.63, create a new invoice.")
  await expect(dialog.getByRole('table')).toContainText('04:30:00 PM')
  await expect(dialog.getByRole('button', { name: 'Yes, reactivate' })).toHaveCount(0)
  await noHorizontalScroll(page)
})

// ------------------------------------------------------------------ 3. sin el permiso

test('sin «Reactivate Invoice»: ve el botón, lee qué permiso necesita y el servidor responde 403', async ({ browser }) => {
  test.skip(E2E_MISSING_USER_REPORTS, 'Set E2E_USER_REPORTS / E2E_PASSWORD_REPORTS')
  const [user] = query(
    `SELECT u.id_rol_system_v2, urr.id_dealer_asigned FROM usuarios u JOIN USUARIO_ROL_REL urr ON urr.id_usuario = u.id_usuario
       JOIN DEALER_REL d ON d.id_dealer_customer = urr.id_dealer_asigned AND d.id_dealer_provider = ${PROVIDER} AND d.fecha_end IS NULL
      WHERE u.login = ${sqlText(E2E_USER_REPORTS)} AND u.estado = 1 LIMIT 1;`,
    ['rol', 'dealer'],
  )
  expect(user, 'E2E_USER_REPORTS is not in the local copy: create it with plans/plan-reunion-juan-18-11/usuario-e2e-reportes.php').toBeTruthy()
  const [deleted] = query(
    `SELECT s.id, s.full_nro, DATE_FORMAT(s.fecha_desde, '%m/%d/%Y'), DATE_FORMAT(s.fecha_hasta, '%m/%d/%Y') FROM INVOICE_STATEMENT s
      WHERE s.id_dealer = ${Number(user.dealer)} AND s.id_dealer_provider = ${PROVIDER} AND s.estado = 0 AND CHAR_LENGTH(s.full_nro) > 3 ORDER BY s.id DESC LIMIT 1;`,
    ['id', 'nro', 'from', 'to'],
  )
  expect(deleted, 'a deleted invoice of the dealer of E2E_USER_REPORTS').toBeTruthy()
  const rol = Number(user.rol)
  expect(scalar(`SELECT COUNT(*) FROM ROL_ACCION_REL WHERE id_rol = ${rol} AND id_rol_accion IN (${INVOICES_MODULE}, ${REACTIVATE});`)).toBe('0')

  // Entra a Invoices, sin el permiso nuevo: así el 403 es por ese permiso y no por el módulo.
  const context = await browser.newContext(test.info().project.use)
  try {
    const page = await context.newPage()
    exec(`INSERT INTO ROL_ACCION_REL (id_rol, id_rol_accion) VALUES (${rol}, ${INVOICES_MODULE});`)
    await login(page, E2E_USER_REPORTS, E2E_PASSWORD_REPORTS)
    const asked: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('/reactivation')) asked.push(r.url())
    })
    await page.goto('/billing/invoices')
    // Tiene un solo dealer: con él tildado, el combo dice «All Dealers» y no su nombre.
    const { scope, apply } = await filtersScope(page)
    await setAllDealers(page, scope, true)
    await page.keyboard.press('Escape')
    await pickDateRange(page, scope, String(deleted.from), String(deleted.to))
    await apply()
    await searchInvoice(page, String(deleted.nro))
    const dialog = await openReactivate(page, String(deleted.nro))
    await expect(dialog).toContainText('You need the permission «Invoices > Reactivate Invoice» to reactivate an invoice.')
    await expect(dialog.getByRole('button', { name: 'Yes, reactivate' })).toHaveCount(0)
    expect(asked).toEqual([])
    expect((await page.request.get(`${API}/invoices/${deleted.id}/reactivation`)).status()).toBe(403)
    const post = await page.request.post(`${API}/invoices/${deleted.id}/reactivate`, { data: { revision: 'a'.repeat(64) } })
    expect(post.status()).toBe(403)
    expect(estado(Number(deleted.id))).toBe('0')
  } finally {
    // Primero la base: si la prueba se corta por tiempo, cerrar el navegador puede no terminar.
    exec(`DELETE FROM ROL_ACCION_REL WHERE id_rol = ${rol} AND id_rol_accion = ${INVOICES_MODULE};`)
    await context.close()
  }
})
