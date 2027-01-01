/**
 * El combo de varias opciones (`LookupMultiSelect`) mientras trae la lista: muestra la ruedita y «Loading…», nunca «No
 * records», que se dice solo cuando la respuesta llegó y no trajo nada (Ignacio, 31/12/2026, en Work Orders). Se prueba
 * en Invoices, «Employee who worked»; el componente es el mismo en Work Orders, WO to be Billed y Districts.
 *
 * La respuesta del servidor se retiene y después se contesta desde la prueba: no depende de los datos ni de la velocidad.
 */
import { expect, test, type Page, type Route } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, login, pickAllDealersAndDatePreset } from './helpers'

const LOOKUP = /\/billing\/invoices\/lookups\/workers/

type Result = { id: number; label: string; sublabel?: string }

/** Retiene el pedido de la lista hasta que la prueba lo contesta con `results`. */
async function holdLookup(page: Page) {
  let answer: (results: Result[]) => void = () => undefined
  const results = new Promise<Result[]>((resolve) => {
    answer = resolve
  })
  await page.route(LOOKUP, async (route: Route) => {
    await route.fulfill({ json: { results: await results, truncated: false } })
  })
  return (list: Result[]) => answer(list)
}

async function openCombo(page: Page) {
  await page.goto('/billing/invoices')
  await pickAllDealersAndDatePreset(page, 'Last 30 days')
  const trigger = page.locator('main').getByRole('combobox').filter({ hasText: 'Search employee' }).first()
  if (!(await trigger.isVisible().catch(() => false))) {
    await page.locator('button[aria-expanded="false"]').filter({ hasText: 'Filters' }).first().click()
  }
  await expect(trigger).toBeEnabled()
  await trigger.click()
  const popover = page.locator('[data-slot="popover-content"]')
  await expect(popover.locator('[cmdk-input]')).toBeVisible()
  return popover
}

test.describe('Combo de varias opciones mientras carga', () => {
  test.beforeEach(async ({ page }) => {
    test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
    await login(page)
  })

  test('muestra «Loading…» y, si no hay nada, recién después «No records»', async ({ page }) => {
    const answer = await holdLookup(page)
    const popover = await openCombo(page)
    await expect(popover.getByRole('status')).toHaveText('Loading…')
    await expect(popover.getByText('No records')).toHaveCount(0)
    await expect(popover.getByRole('button', { name: 'Check all', exact: true })).toBeDisabled()

    answer([])
    await expect(popover.getByText('No records')).toBeVisible()
    await expect(popover.getByRole('status')).toHaveCount(0)
  })

  test('muestra «Loading…» y después las opciones, con el segundo renglón legible en la fila resaltada', async ({ page }) => {
    const answer = await holdLookup(page)
    const popover = await openCombo(page)
    await expect(popover.getByRole('status')).toHaveText('Loading…')

    answer([
      { id: 1, label: 'First option', sublabel: 'First detail' },
      { id: 2, label: 'Second option', sublabel: 'Second detail' },
    ])
    await expect(popover.getByRole('button', { name: 'Check all (2)' })).toBeEnabled()
    await expect(popover.getByRole('status')).toHaveCount(0)
    const row = popover.locator('[cmdk-item][data-selected="true"]')
    await expect(row).toHaveCount(1)
    const color = (text: string | RegExp) => row.getByText(text).evaluate((el) => getComputedStyle(el).color)
    expect(await color(/ detail$/), 'el segundo renglón usa el mismo color que el nombre').toBe(await color(/ option$/))
  })
})
