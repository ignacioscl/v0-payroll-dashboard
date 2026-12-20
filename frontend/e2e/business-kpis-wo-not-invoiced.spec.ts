/**
 * Business KPIs › «WO Not Invoiced» → WO to be Billed, el camino entero (plans/plan-wo-not-invoiced-y-bug-buscador-recurring,
 * T9), en 1280×800 y 375×812, contra http://pro.srs.com local (copia del 04/12/2026) con el usuario de `.env.e2e.local`.
 *
 * - Un solo dealer con WO sin facturar (29/11/2026: Southern Palms Mazda, $90.00): el clic en la tarjeta va directo a WO
 *   to be Billed, sin modal, con el dealer y el rango puestos, y sin pedir un documento nuevo.
 * - Varios dealers (04/12/2026): el clic abre el modal; el pie = la tarjeta; el clic en un dealer lleva a WO to be Billed
 *   con ese dealer, y allí «Work orders» = las WO de la fila y «WO Not Invoiced» = la plata de la fila.
 * - Con «Filter by completion date»: el primer pedido de la lista de WO to be Billed ya sale con Status = Completed.
 */
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, filtersScope, login, noHorizontalScroll, pickDateRange, setAllDealers } from './helpers'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)

/**
 * Business KPIs › Billing con un día y los dealers: todos, o solo los nombrados. Con todos los dealers de Auto Wax en un
 * día cargado, el backend local contesta «busy» (503) a alguna de las consultas pesadas que la pantalla manda juntas
 * (preexistente, no de este plan): el caso de varios dealers usa dos.
 */
async function openBilling(page: Page, day: string, dealers?: string[]) {
  await page.goto('/reports/business-kpis')
  const { scope, apply } = await filtersScope(page)
  if (dealers) {
    await setAllDealers(page, scope, false)
    const popover = page.locator('[data-slot="popover-content"]')
    for (const name of dealers) {
      await popover.locator('[cmdk-input]').fill(name)
      await popover.locator('[cmdk-item]').filter({ hasText: name }).first().click()
    }
  } else {
    await setAllDealers(page, scope, true)
  }
  await page.keyboard.press('Escape')
  await pickDateRange(page, scope, day)
  await apply()
  await expect(page.getByRole('tab', { name: 'Billing' })).toBeVisible()
}

const TWO_DEALERS = ['Porsche of Melbourne', 'Mercedes-Benz of Melbourne']

/** La tarjeta «WO Not Invoiced» de Business KPIs (fila Income). */
const card = (page: Page) => page.locator('main [data-slot="kpi-card"]').filter({ hasText: /WO Not Invoiced/i }).first()

/** Una tarjeta de arriba de WO to be Billed, por su rótulo. */
const stat = (page: Page, label: string) =>
  page.locator('main').locator('div.rounded-lg').filter({ has: page.locator('p', { hasText: new RegExp(`^${label}$`, 'i') }) }).first()

function countDocuments(page: Page) {
  const box = { n: 0 }
  page.on('request', (r) => {
    if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) box.n += 1
  })
  return box
}

test('one dealer: the card goes straight to WO to be Billed with the dealer and the range', async ({ page }) => {
  test.setTimeout(240_000)
  await login(page)
  await openBilling(page, '11/29/2026')
  await expect(card(page)).toContainText('$90.00', { timeout: 120_000 })
  const documents = countDocuments(page)
  await card(page).click()
  await expect(page).toHaveURL(/\/billing\/wo-to-be-billed/, { timeout: 60_000 })
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(stat(page, 'WO Not Invoiced')).toContainText('$90.00', { timeout: 120_000 })
  await expect(stat(page, 'Work orders')).toContainText('1')
  expect(documents.n, 'the card reloaded the page').toBe(0)
  await noHorizontalScroll(page)
})

test('several dealers: the modal, its footer = the card, and a dealer opens WO to be Billed with its numbers', async ({ page }) => {
  test.setTimeout(300_000)
  await login(page)
  await openBilling(page, '12/04/2026', TWO_DEALERS)
  await expect(card(page)).toContainText(/\$[\d,]+\.\d{2}/, { timeout: 120_000 })
  const cardValue = /\$[\d,]+\.\d{2}/.exec(await card(page).innerText())?.[0] as string
  await card(page).click()
  const dialog = page.getByRole('dialog', { name: 'WO Not Invoiced by dealer' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText('Click a dealer to open WO to be Billed with these work orders.')).toBeVisible()
  const rows = dialog.locator('tbody tr')
  await expect(rows).toHaveCount(TWO_DEALERS.length, { timeout: 120_000 })
  await expect(dialog.getByText('Total', { exact: true }).locator('..')).toContainText(cardValue)
  await noHorizontalScroll(page)

  const first = rows.first()
  const cells = await first.locator('td').allInnerTexts()
  const rowValue = cells[cells.length - 1].trim()
  const rowWos = cells[cells.length - 2].trim()
  const documents = countDocuments(page)
  await first.getByRole('link').first().click()
  await expect(page).toHaveURL(/\/billing\/wo-to-be-billed/, { timeout: 60_000 })
  await expect(stat(page, 'WO Not Invoiced')).toContainText(rowValue, { timeout: 120_000 })
  await expect(stat(page, 'Work orders')).toContainText(rowWos)
  expect(documents.n, 'the link reloaded the page').toBe(0)
  await noHorizontalScroll(page)
})

test('with «Filter by completion date» the first list request already asks Status = Completed', async ({ page }) => {
  test.setTimeout(300_000)
  await login(page)
  await openBilling(page, '12/04/2026', TWO_DEALERS)
  await page.locator('#billing-filter-date-done').click()
  await expect(card(page)).toContainText(/\$[\d,]+\.\d{2}/, { timeout: 120_000 })
  const firstList: string[] = []
  page.on('request', (r) => {
    // El pedido de la lista al Nest (no el prefetch de la página de Next, `?_rsc=`).
    if (/\/api\/.*\/wo-to-be-billed\?/.test(r.url()) && firstList.length === 0) firstList.push(r.url())
  })
  await card(page).click()
  const dialog = page.getByRole('dialog', { name: 'WO Not Invoiced by dealer' })
  await expect(dialog).toBeVisible()
  await expect(dialog.getByText(/· by completion date$/)).toBeVisible()
  const rows = dialog.locator('tbody tr')
  await expect(rows.first()).toBeVisible({ timeout: 120_000 })
  const cells = await rows.first().locator('td').allInnerTexts()
  const rowValue = cells[cells.length - 1].trim()
  await rows.first().getByRole('link').first().click()
  await expect(page).toHaveURL(/\/billing\/wo-to-be-billed/, { timeout: 60_000 })
  await expect(stat(page, 'WO Not Invoiced')).toContainText(rowValue, { timeout: 120_000 })
  expect(firstList[0], 'the first list request').toMatch(/status=7/)
})
