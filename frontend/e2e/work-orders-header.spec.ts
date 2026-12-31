/**
 * La barra de arriba en Work Orders y los distritos (plans/plan-wo-v0-e0-preparacion, T4), en compu y en celular
 * (375 px), con el Chromium de Playwright y la sesión del Admin General (`work-orders-session.ts`).
 *
 * - Sobre la maqueta (que existe solo en desarrollo): la barra está en el modo de Work Orders, su rango no se mezcla con
 *   el de WO to be Billed ni con el de Reconciliations, y se recuerda 30 minutos.
 * - En Billing › Invoices: el filtro de distritos, en la barra de compu y en la hoja de filtros de celular.
 *
 * No guarda nada; entrar a legacy deja su fila de ingreso en la base local (lo autoriza Ignacio al pedir el control).
 */
import type { Locator, Page } from '@playwright/test'

import {
  E2E_MISSING_WO_ADMIN,
  E2E_MISSING_WO_ADMIN_REASON,
  addDays,
  dealersComboReady,
  filtersScope,
  mdy,
  noHorizontalScroll,
  openMobileMenuIfNeeded,
  pickDateRange,
} from './helpers'
import { expect, test } from './work-orders-session'

test.skip(E2E_MISSING_WO_ADMIN, E2E_MISSING_WO_ADMIN_REASON)

const MOCK = '/components/work-orders-mock'
/**
 * La pantalla real. El menú lleva ahí (la maqueta salió del menú y queda solo por su dirección): a donde estas pruebas
 * llegan **por el menú**, llegan a la real, que usa el mismo rango y la misma memoria. Lo que necesita los dealers y
 * distritos de ejemplo sigue sobre la maqueta (la barra de la pantalla real muestra los de la empresa de la sesión).
 */
const WORK_ORDERS = '/work-orders'
const WO_TO_BE_BILLED = '/billing/wo-to-be-billed'
const RECONCILIATIONS = '/billing/reconciliations'
const INVOICES = '/billing/invoices'
const KEYS = { workOrders: 'srs.workOrders.header', woToBeBilled: 'srs.woToBeBilled.header', reconciliations: 'srs.reconciliations.header' }

/** Tres días distintos del mes pasado (siempre anteriores a hoy), como los muestra la barra. */
const firstOfMonth = `${new Date().toISOString().slice(0, 8)}01`
const DAY_WORK_ORDERS = mdy(addDays(firstOfMonth, -20))
const DAY_WO_TO_BE_BILLED = mdy(addDays(firstOfMonth, -19))
const DAY_RECONCILIATIONS = mdy(addDays(firstOfMonth, -18))

/** Un combo de la barra por lo que dice (un `combobox` no toma su nombre del texto: se busca por contenido). */
const combo = (scope: Locator, text: string) => scope.locator('[role="combobox"]').filter({ hasText: text }).first()
const rangeOf = (day: string) => `${day} – ${day}`
const dateButton = (scope: Locator, name: string | RegExp) => scope.getByRole('button', { name }).first()

/** Va a otra pantalla por el menú, sin recargar: lo que la barra tiene en memoria sigue ahí. */
async function menuGo(page: Page, group: string, href: string) {
  const link = page.locator(`a[href="${href}"]:visible`).first()
  // El grupo del menú se despliega con una animación: se abre solo si está cerrado y el clic se reintenta hasta que entra.
  await expect(async () => {
    await openMobileMenuIfNeeded(page)
    if (!(await link.isVisible().catch(() => false))) {
      const groupButton = page.getByRole('button', { name: group, exact: true }).locator('visible=true').first()
      if ((await groupButton.getAttribute('aria-expanded')) !== 'true') await groupButton.click()
    }
    await link.click({ timeout: 5_000 })
  }).toPass({ timeout: 45_000 })
  await expect(page).toHaveURL(new RegExp(`${href}$`), { timeout: 60_000 })
  await screenReady(page)
}

/** La pantalla ya está: en celular, con el menú cerrado y el botón de filtros a la vista (si no, `filtersScope` lee la barra de compu). */
async function screenReady(page: Page) {
  await expect(page.locator('main h1').first()).toBeVisible({ timeout: 60_000 })
  if ((page.viewportSize()?.width ?? 1280) < 768) await expect(page.getByRole('button', { name: 'Open filters' })).toBeVisible({ timeout: 30_000 })
}

/** Lo que muestra el calendario de la barra en la pantalla abierta (en celular, dentro de la hoja de filtros). */
async function expectHeaderDate(page: Page, name: string | RegExp) {
  const header = await filtersScope(page)
  await expect(dateButton(header.scope, name)).toBeVisible({ timeout: 30_000 })
  await header.apply()
}

async function setHeaderDate(page: Page, day: string) {
  const header = await filtersScope(page)
  await pickDateRange(page, header.scope, day)
  await header.apply()
}

/** Cuántos dealers ofrece el combo de la barra (lo abre, cuenta y lo cierra). */
async function dealersOffered(page: Page, scope: Locator): Promise<number> {
  await (await dealersComboReady(scope)).click()
  const popover = page.locator('[data-slot="popover-content"]')
  await expect(popover.locator('[cmdk-item]').first()).toBeVisible()
  const count = await popover.locator('[cmdk-item]').count()
  await page.keyboard.press('Escape')
  await expect(popover).toHaveCount(0)
  return count
}

test.describe('Work Orders — la barra de arriba', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(MOCK)
    await page.evaluate((keys) => keys.forEach((k) => window.localStorage.removeItem(k)), Object.values(KEYS))
    await page.goto(MOCK)
    await screenReady(page)
  })

  test('está en el modo de Work Orders: sin buscador de empleado, con distritos, varios dealers y el rango vacío', async ({ page }) => {
    const header = await filtersScope(page)
    await expect(header.scope.locator('[role="combobox"]').filter({ hasText: 'Employee' })).toHaveCount(0)
    await expect(combo(header.scope, 'All districts')).toBeVisible()
    await expect(dateButton(header.scope, 'Select dates')).toBeVisible()

    // Varios dealers a la vez (con «All Dealers» y casillas), no el combo de a uno de WO to be Billed.
    await (await dealersComboReady(header.scope)).click()
    const popover = page.locator('[data-slot="popover-content"]')
    await expect(popover.locator('button').filter({ hasText: /All Dealers/i }).first()).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await header.apply()
    await noHorizontalScroll(page)
  })

  test('los distritos acotan los dealers de la barra', async ({ page }) => {
    const header = await filtersScope(page)
    const popover = page.locator('[data-slot="popover-content"]')
    expect(await dealersOffered(page, header.scope)).toBe(3)
    await combo(header.scope, 'All districts').click()
    await popover.locator('[cmdk-item]').filter({ hasText: 'Central Florida' }).click()
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await expect(combo(header.scope, 'Central Florida')).toBeVisible()
    // «Central Florida» tiene un solo dealer de ejemplo: el combo de dealers ofrece solo ese.
    expect(await dealersOffered(page, header.scope)).toBe(1)
    await header.apply()
  })

  test('su rango no se mezcla con el de WO to be Billed ni con el de Reconciliations, y al volver lo recuerda', async ({ page }) => {
    // Work Orders: se elige un rango.
    await setHeaderDate(page, DAY_WORK_ORDERS)

    // WO to be Billed y Reconciliations siguen sin rango; ahí se elige otro en cada una.
    await menuGo(page, 'Billing', WO_TO_BE_BILLED)
    await expectHeaderDate(page, 'Select dates')
    await setHeaderDate(page, DAY_WO_TO_BE_BILLED)

    await menuGo(page, 'Billing', RECONCILIATIONS)
    await expectHeaderDate(page, 'Select dates')
    await setHeaderDate(page, DAY_RECONCILIATIONS)

    // Al revés: Work Orders conserva el suyo (también la pantalla real, a la que lleva el menú), y WO to be Billed el suyo.
    await menuGo(page, 'Work Orders', WORK_ORDERS)
    await expectHeaderDate(page, rangeOf(DAY_WORK_ORDERS))
    await menuGo(page, 'Billing', WO_TO_BE_BILLED)
    await expectHeaderDate(page, rangeOf(DAY_WO_TO_BE_BILLED))

    // Cada pantalla guardó lo suyo con su clave, y ninguna escribió en la de otra.
    const saved = await page.evaluate(
      (keys) => Object.fromEntries(Object.entries(keys).map(([name, key]) => [name, window.localStorage.getItem(key) ?? ''])),
      KEYS,
    )
    const ymd = (day: string) => `${day.slice(6)}-${day.slice(0, 2)}-${day.slice(3, 5)}`
    expect(saved.workOrders).toContain(ymd(DAY_WORK_ORDERS))
    expect(saved.workOrders).not.toContain(ymd(DAY_WO_TO_BE_BILLED))
    expect(saved.workOrders).not.toContain(ymd(DAY_RECONCILIATIONS))
    expect(saved.woToBeBilled).toContain(ymd(DAY_WO_TO_BE_BILLED))
    expect(saved.woToBeBilled).not.toContain(ymd(DAY_WORK_ORDERS))
    expect(saved.reconciliations).not.toContain(ymd(DAY_WORK_ORDERS))

    // Recargando la página, Work Orders vuelve con su rango.
    await page.goto(MOCK)
    await screenReady(page)
    await expectHeaderDate(page, rangeOf(DAY_WORK_ORDERS))
  })

  test('pasados 30 minutos desde la última vez, el rango arranca vacío', async ({ page }) => {
    await setHeaderDate(page, DAY_WORK_ORDERS)
    await page.goto(INVOICES)
    await expect(page.locator('main h1').first()).toBeVisible({ timeout: 60_000 })
    await page.evaluate((key) => {
      const saved = JSON.parse(window.localStorage.getItem(key) ?? '{}')
      window.localStorage.setItem(key, JSON.stringify({ ...saved, at: Date.now() - 31 * 60 * 1000 }))
    }, KEYS.workOrders)
    await page.goto(MOCK)
    await screenReady(page)
    await expectHeaderDate(page, 'Select dates')
  })
})

test.describe('Billing › Invoices — distritos', () => {
  test('el filtro está en la barra de compu y en la hoja de filtros de celular, y acota los dealers', async ({ page }) => {
    const districts = page.waitForResponse((r) => r.url().includes('/billing/invoices/lookups/districts') && r.status() === 200, { timeout: 60_000 })
    await page.goto(INVOICES)
    await screenReady(page)
    const header = await filtersScope(page)
    const districtsCombo = combo(header.scope, 'All districts')
    await expect(districtsCombo).toBeVisible()
    // Invoices sí tiene el buscador de empleado (Work Orders no).
    await expect(combo(header.scope, 'Employee')).toBeVisible()
    const before = await dealersOffered(page, header.scope)

    // Se elige un distrito con menos dealers que la empresa: el combo de dealers queda acotado a los de ese distrito.
    await districtsCombo.click()
    const body = (await (await districts).json()) as { results: Array<{ label: string; dealerIds: number[] }> }
    const district = body.results.find((d) => d.dealerIds.length > 0 && d.dealerIds.length < before)
    expect(district, 'the company of the session has no district with fewer dealers than the company').toBeTruthy()
    const popover = page.locator('[data-slot="popover-content"]')
    await popover.locator('[cmdk-item]').filter({ hasText: district!.label }).first().click()
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await expect(combo(header.scope, district!.label)).toBeVisible()
    const after = await dealersOffered(page, header.scope)
    expect(after).toBeGreaterThan(0)
    expect(after).toBeLessThanOrEqual(district!.dealerIds.length)
    expect(after).toBeLessThan(before)
    await header.apply()
    await noHorizontalScroll(page)

    // Al salir de la pantalla la selección de distritos no pasa a la siguiente.
    await menuGo(page, 'Work Orders', WORK_ORDERS)
    const next = await filtersScope(page)
    await expect(combo(next.scope, 'All districts')).toBeVisible()
    await next.apply()
  })
})
