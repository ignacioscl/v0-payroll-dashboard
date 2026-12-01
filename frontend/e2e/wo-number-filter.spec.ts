/**
 * Filtro de WO de a una (`components/billing/wo-number-filter.tsx`, pedido de Ignacio del 29/11/2026, en lugar del cuadro
 * de texto libre «Multiple work orders»), en las dos pantallas que lo usan: Reconciliations y Invoices.
 * Se agrega con Enter o con el botón «+» (solo ícono, con su tooltip); queda una etiqueta con su X; no entra una WO
 * repetida, ni dos juntas, ni una que la pantalla no encuentra (el error va debajo del campo, y el foco queda en él).
 * Solo lee: no graba nada.
 */
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, login, pickDealerAndRange } from './helpers'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)

const DEALER = 'AutoNation Chevrolet Pembroke Pines' // 664
const WO_A = 'CPP50278'
const WO_B = 'CPP50354'
const NOT_A_WO = 'ZZ99999999'

async function checkFilter(page: Page, inputId: string, notFound: RegExp) {
  const input = page.locator(`#${inputId}`)
  const add = input.locator('xpath=..').getByRole('button', { name: /^Add WO$/ })
  const chips = page.locator('main').getByRole('button', { name: /^Clear CPP\d+$/ })

  // Enter agrega y deja el campo vacío, con el foco.
  await input.fill(WO_A)
  await input.press('Enter')
  await expect(page.locator('main').getByRole('button', { name: `Clear ${WO_A}` })).toBeVisible({ timeout: 30_000 })
  await expect(input).toHaveValue('')
  await expect(input).toBeFocused()

  // El botón «+» (solo ícono) también agrega.
  await expect(add).toHaveText('')
  await input.fill(WO_B)
  await add.click()
  await expect(page.locator('main').getByRole('button', { name: `Clear ${WO_B}` })).toBeVisible({ timeout: 30_000 })
  await expect(chips).toHaveCount(2)

  // Repetida (aunque cambien las mayúsculas): no entra y avisa.
  await input.fill(WO_A.toLowerCase())
  await input.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: `WO ${WO_A.toLowerCase()} is already in the list.` })).toBeVisible()
  await expect(chips).toHaveCount(2)
  await expect(input).toHaveAttribute('aria-invalid', 'true')

  // Dos juntas: de a una.
  await input.fill(`${WO_A}, ${WO_B}`)
  await input.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: 'Add one WO at a time.' })).toBeVisible()
  await expect(chips).toHaveCount(2)

  // Una que no existe para lo que mira la pantalla: no entra y avisa.
  await input.fill(NOT_A_WO)
  await input.press('Enter')
  await expect(page.getByRole('alert').filter({ hasText: notFound })).toBeVisible({ timeout: 30_000 })
  await expect(chips).toHaveCount(2)
  await expect(input).toHaveValue(NOT_A_WO)
  await expect(input).toBeFocused()

  // La X saca una.
  await page.locator('main').getByRole('button', { name: `Clear ${WO_A}` }).click()
  await expect(chips).toHaveCount(1)
}

test('Reconciliations: el filtro de WO se arma de a una', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.goto('/billing/reconciliations')
  await pickDealerAndRange(page, DEALER, '10/01/2026', '11/30/2026')
  await checkFilter(page, 'recon-wo-filter-input', new RegExp(`^WO ${NOT_A_WO} has no open lines for this dealer and dates\\.$`))
  // Ya no está el cuadro de texto libre.
  await expect(page.getByRole('button', { name: 'Search multiple WO numbers' })).toHaveCount(0)
})

test('Invoices: el filtro de WO se arma de a una', async ({ page }) => {
  test.setTimeout(180_000)
  await login(page)
  await page.goto('/billing/invoices')
  await pickDealerAndRange(page, DEALER, '10/01/2026', '11/30/2026')
  const input = page.locator('#inv-wo-filter-input')
  if (!(await input.isVisible().catch(() => false))) await page.locator('main').getByRole('button', { name: /^Filters/ }).click()
  await expect(input).toBeVisible({ timeout: 30_000 })
  await checkFilter(page, 'inv-wo-filter-input', new RegExp(`^No invoice has WO ${NOT_A_WO}\\.$`))
})
