/**
 * Las tablas de los cuadros de Billing › Invoices (Ignacio, 27/12/2026): «TTK invoice detail» y «Sent emails audit» usan el
 * DataTable, con los títulos a la vista y, en compu, sin columnas cortadas. Solo lee. Datos de la copia local: TMI2178 y LFT11299.
 */
import { expect, test, type Locator, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, login, noHorizontalScroll, pickDealerAndRange } from './helpers'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)

async function openInvoice(page: Page, dealer: string, from: string, to: string, nro: string): Promise<Locator> {
  await login(page)
  await page.goto('/billing/invoices')
  await pickDealerAndRange(page, dealer, from, to)
  const input = page.locator('#invoice-nro-search')
  if (!(await input.isVisible().catch(() => false))) await page.locator('main').getByRole('button', { name: /^Filters/ }).first().click()
  // La fila ya puede estar por las fechas: hay que esperar el resultado de la búsqueda, que redibuja la lista.
  const searched = page.waitForResponse((r) => r.url().includes('/billing/invoices?') && r.url().includes(`search=${nro}`) && r.url().includes('all'), {
    timeout: 30_000,
  }).catch(() => null)
  await input.fill(nro)
  await Promise.race([searched, page.waitForTimeout(3_000)])
  const row = page.locator('main tbody tr').filter({ hasText: nro }).first()
  await expect(row).toBeVisible({ timeout: 30_000 })
  return row
}

async function checkTable(page: Page, dialog: Locator) {
  // El cuadro termina de abrirse antes de medir.
  await dialog.evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)))
  const { covered, cut } = await dialog.evaluate((el) => {
    const th = el.querySelector('thead th') as HTMLElement
    const box = th.getBoundingClientRect()
    const scroller = el.querySelector('table')!.parentElement!
    return {
      covered: !th.contains(document.elementFromPoint(box.left + 20, box.top + 6)),
      cut: scroller.scrollWidth - scroller.clientWidth,
    }
  })
  expect(covered, 'algo tapa los títulos de las columnas').toBe(false)
  if (test.info().project.name === 'desktop') expect(cut, 'hay columnas cortadas').toBeLessThanOrEqual(1)
  await noHorizontalScroll(page)
}

test('TTK invoice detail', async ({ page }) => {
  const row = await openInvoice(page, 'Tesla Miami Gardens', '11/02/2026', '11/08/2026', 'TMI2178')
  await row.getByRole('button', { name: 'View detail' }).click()
  await page.getByRole('button', { name: 'View TTK detail' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.locator('tbody tr')).toHaveCount(6)
  await expect(dialog).toContainText('11/06/2026 (Fri)')
  await checkTable(page, dialog)
})

test('Sent emails audit', async ({ page }) => {
  const row = await openInvoice(page, 'AutoNation Land Rover Ft Lauderdale', '11/16/2026', '11/22/2026', 'LFT11299')
  await row.getByRole('button', { name: 'Actions', exact: true }).click()
  await page.getByRole('menuitem', { name: /email/i }).click()
  await page.getByRole('button', { name: 'Sent emails audit' }).click()
  const dialog = page.getByRole('dialog').filter({ has: page.getByRole('heading', { name: 'Sent emails audit' }) })
  await expect(dialog.locator('tbody tr').first()).toBeVisible()
  await checkTable(page, dialog)
})
