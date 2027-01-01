/**
 * Las capturas de la maqueta de Work Orders (plans/plan-wo-v0-e0-preparacion, T3), en compu (1280×800) y en celular
 * (375×812), con el Chromium de Playwright. No es un control: saca las imágenes que van en
 * `plans/plan-wo-v0-e0-preparacion/maqueta/index.html` (lo arma `maqueta/generar_index.py`, que usa estos mismos nombres).
 *
 * Corre solo cuando se le dice dónde dejarlas:
 *   WO_CAPTURES_DIR=/…/plans/plan-wo-v0-e0-preparacion/maqueta/capturas pnpm exec playwright test wo-mock-captures
 *
 * La maqueta existe solo en desarrollo y no guarda nada. Se entra con la sesión de `work-orders-session.ts`.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator, Page } from '@playwright/test'

import { E2E_MISSING_WO_ADMIN, E2E_MISSING_WO_ADMIN_REASON, filtersScope, openMobileMenuIfNeeded } from './helpers'
import { expect, test } from './work-orders-session'

const DIR = process.env.WO_CAPTURES_DIR ?? ''
test.skip(!DIR, 'Set WO_CAPTURES_DIR to the folder where the captures go')
test.skip(E2E_MISSING_WO_ADMIN, E2E_MISSING_WO_ADMIN_REASON)

const MOCK = '/components/work-orders-mock'
const DESKTOP = { width: 1280, height: 800 }

const button = (page: Page, name: string | RegExp) => page.getByRole('button', { name }).first()
/** Un combo de la barra por lo que dice (un `combobox` no toma su nombre del texto: se busca por contenido). */
const combo = (scope: Locator, text: string) => scope.locator('[role="combobox"]').filter({ hasText: text }).first()
const dialog = (page: Page) => page.getByRole('dialog').last()

/** El menú «⋯» de una fila y una de sus acciones. */
async function rowAction(page: Page, action: string, row = 0) {
  await page.getByRole('button', { name: 'Actions', exact: true }).nth(row).click()
  await page.getByRole('menuitem', { name: action, exact: true }).click()
}

/** Tilda las filas de esas WO (por su número). */
async function selectRows(page: Page, numbers: string[]) {
  for (const wo of numbers) {
    await page.locator('tbody tr').filter({ hasText: wo }).first().getByRole('checkbox', { name: 'Select work order' }).click()
  }
}

async function showDetails(page: Page) {
  await page.getByRole('button', { name: 'Show details' }).first().click()
}

/**
 * «Con quién se mira» es un control solo de la maqueta y solo de compu: en celular se ensancha la ventana para tocarlo y
 * se vuelve al ancho de antes (lo elegido queda).
 */
async function asView(page: Page, view: 'Dealer' | 'Sin Create WO') {
  const size = page.viewportSize()
  if (size && size.width < 768) await page.setViewportSize(DESKTOP)
  await page.getByRole('radio', { name: view, exact: true }).click()
  if (size && size.width < 768) await page.setViewportSize(size)
}
const asDealer = (page: Page) => asView(page, 'Dealer')

/** «New Work Order» con un VIN: abre el formulario (o, sin «Create WO», solo la ficha del auto). */
async function newWorkOrder(page: Page) {
  await button(page, 'New Work Order').click()
  await page.locator('#wo-new-vin').fill('1HGCY2F57RA091346')
  await dialog(page).getByRole('button', { name: 'Continue', exact: true }).click()
}

async function menuGo(page: Page, href: string) {
  const link = page.locator(`a[href="${href}"]:visible`).first()
  await expect(async () => {
    await openMobileMenuIfNeeded(page)
    if (!(await link.isVisible().catch(() => false))) {
      const groupButton = page.getByRole('button', { name: 'Work Orders', exact: true }).locator('visible=true').first()
      if ((await groupButton.getAttribute('aria-expanded')) !== 'true') await groupButton.click()
    }
    await link.click({ timeout: 5_000 })
  }).toPass({ timeout: 45_000 })
  await expect(page).toHaveURL(new RegExp(`${href}$`))
}

/** Cada captura: su nombre (el que usa `generar_index.py`) y cómo se llega desde la lista recién abierta. */
const SHOTS: Array<{ name: string; steps?: (page: Page) => Promise<void>; start?: string; fullPage?: boolean }> = [
  // 1. Lista
  { name: '01-lista' },
  { name: '01-lista-filtros', steps: async (page) => button(page, /^Filters/).click() },
  { name: '01-lista-menu-fila', steps: async (page) => page.getByRole('button', { name: 'Actions', exact: true }).first().click() },
  { name: '01-lista-recordatorios', steps: async (page) => button(page, /^Reminders/).click() },
  { name: '01-lista-repeticiones', steps: async (page) => button(page, /^Repetition services/).click() },
  {
    name: '01-lista-barra',
    steps: async (page) => {
      const header = await filtersScope(page)
      await combo(header.scope, 'All districts').click()
    },
  },
  // 2. Detalle de la fila
  { name: '02-detalle', steps: showDetails, fullPage: true },
  {
    name: '02-historial',
    steps: async (page) => {
      await showDetails(page)
      await button(page, 'View log').click()
    },
  },
  // 3. Fotos, daños, adjuntos, mapa, llave y encuestas
  { name: '03-fotos', steps: async (page) => button(page, /^Photos: /).click() },
  {
    name: '03-danos',
    steps: async (page) => {
      await showDetails(page)
      await button(page, 'View damages').click()
    },
  },
  { name: '03-adjuntos', steps: async (page) => button(page, 'View attachments').click() },
  { name: '03-mapa', steps: async (page) => button(page, 'View WO location').click() },
  { name: '03-llave', steps: async (page) => button(page, /has the key$/).click() },
  { name: '03-encuestas', steps: async (page) => button(page, 'View survey').click() },
  // 4. Cambiar estado
  { name: '04-estado', steps: async (page) => rowAction(page, 'Change status') },
  {
    // Las WO tildadas tienen que ser de un solo dealer: sin eso el cuadro solo muestra el aviso.
    name: '04-estado-varias',
    steps: async (page) => {
      await selectRows(page, ['PAG05517', 'PAG05509'])
      await button(page, /^Change selected/).click()
    },
  },
  {
    // Las dos de Coral Ridge Cars están Completed: al aplicar otro estado quedan en la lista de errores, con su motivo.
    name: '04-estado-varias-errores',
    steps: async (page) => {
      await selectRows(page, ['CRC02264', 'CRC02259'])
      await button(page, /^Change selected/).click()
      // «Apply status» se habilita al elegir un estado: Arrived, que una WO Completed no acepta.
      await dialog(page).getByText('Arrived', { exact: true }).click()
      await dialog(page).getByRole('button', { name: 'Apply status', exact: true }).click()
      await dialog(page).getByText(/^Work orders not changed: /).scrollIntoViewIfNeeded()
      await expect(dialog(page).getByText(/^Work orders not changed: /)).toBeVisible()
    },
  },
  // 5. Aprobar, desaprobar e inspección
  { name: '05-aprobar', steps: async (page) => button(page, 'Wrong department').click() },
  { name: '05-desaprobar', steps: async (page) => button(page, /^Approved By: /).click() },
  { name: '05-inspeccion', steps: async (page) => button(page, 'Inspection pending').click() },
  { name: '05-eliminar', steps: async (page) => rowAction(page, 'Delete WO') },
  // 6. Imprimir, mandar por mail y Excel
  {
    name: '06-imprimir',
    steps: async (page) => {
      await page.getByRole('checkbox', { name: 'Select all loaded work orders' }).click()
      await button(page, 'Print / Email').click()
    },
  },
  { name: '06-excel', steps: async (page) => button(page, 'Excel').click() },
  // 7. Formulario, lado del proveedor
  { name: '07-alta-vin', steps: async (page) => button(page, 'New Work Order').click() },
  { name: '07-alta', steps: newWorkOrder },
  {
    // Sin «Work Orders > Create WO»: la ficha del auto y su historial, sin el formulario.
    name: '07-ficha-sin-create',
    steps: async (page) => {
      await asView(page, 'Sin Create WO')
      await newWorkOrder(page)
    },
  },
  { name: '07-edicion', steps: async (page) => rowAction(page, 'Edit WO') },
  // 8. Formulario, lado del dealer
  {
    name: '08-edicion-dealer',
    steps: async (page) => {
      await asDealer(page)
      await rowAction(page, 'Edit WO')
    },
  },
  { name: '08-lista-dealer', steps: asDealer },
  // 9. Duplicated y By Vendors
  { name: '09-duplicadas', start: `${MOCK}/duplicated` },
  {
    name: '09-vendors',
    steps: async (page) => {
      await asDealer(page)
      await menuGo(page, `${MOCK}/vendors`)
    },
  },
  // 10. Billing › Invoices: los distritos (en celular, en la hoja de filtros)
  {
    name: '10-invoices-distritos',
    start: '/billing/invoices',
    steps: async (page) => {
      const header = await filtersScope(page)
      await expect(combo(header.scope, 'All districts')).toBeVisible({ timeout: 30_000 })
    },
  },
]

test.describe('capturas de la maqueta de Work Orders', () => {
  test.beforeAll(() => mkdirSync(DIR, { recursive: true }))

  for (const shot of SHOTS) {
    test(shot.name, async ({ page }, testInfo) => {
      await page.goto(shot.start ?? MOCK)
      await expect(page.locator('main h1').first()).toBeVisible({ timeout: 60_000 })
      if (!shot.start) await expect(page.getByRole('button', { name: 'Actions', exact: true }).first()).toBeVisible({ timeout: 60_000 })
      // En compu, el menú lateral desplegado: Work Orders es un grupo del menú.
      if ((page.viewportSize()?.width ?? 0) >= 768) await openMobileMenuIfNeeded(page)
      await shot.steps?.(page)
      // El indicador de Next en desarrollo (la «N» de abajo a la izquierda) no es de la pantalla y tapa botones.
      await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' })
      // Lo que se abrió terminó su animación y cargó sus imágenes.
      await page.waitForLoadState('networkidle').catch(() => undefined)
      await page.waitForTimeout(500)
      await page.screenshot({ path: join(DIR, `${shot.name}-${testInfo.project.name}.png`), fullPage: shot.fullPage ?? false })
    })
  }
})
