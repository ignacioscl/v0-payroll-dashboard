/**
 * La sesión de los e2e de Work Orders (plans/plan-wo-v0-e0-preparacion, D10). Hasta el cierre de la etapa 5 la pantalla
 * la ve solo el Admin General, y Nest toma su empresa del token que firma legacy al elegirla. Por eso se entra como en la
 * vida real: login en legacy, elegir una empresa proveedora en su selector y pasar a PRO con el botón «PRO».
 *
 * - Se entra **una sola vez por corrida**, con la pantalla de compu (el botón «PRO» de legacy no se ve por debajo de
 *   992 px), y esa sesión se reusa en las pruebas de celular.
 * - Antes de entregar la sesión comprueba qué empresa quedó: la de `E2E_WO_COMPANY_ID`, y que Nest la acepta para Work
 *   Orders (los combos responden 200). Si no, falla y dice por qué.
 * - Entrar a legacy deja su fila de ingreso y de acceso en la base local: correr estos e2e lo autoriza Ignacio.
 *
 * Uso: `import { test } from './work-orders-session'` en lugar del `test` de Playwright, y arriba de todo
 * `test.skip(E2E_MISSING_WO_ADMIN, E2E_MISSING_WO_ADMIN_REASON)`.
 */
import { existsSync, mkdirSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { expect, test as base, type Browser } from '@playwright/test'

import { E2E_MISSING_WO_ADMIN, E2E_MISSING_WO_ADMIN_REASON, E2E_WO_ADMIN_PASSWORD, E2E_WO_ADMIN_USER, E2E_WO_COMPANY_ID, LEGACY } from './helpers'

/**
 * Dónde queda la sesión. Corriendo Playwright a mano, en `test-results/`, que se vacía al empezar cada corrida.
 * `control_etapa.sh` corre compu y celular por separado y pasa un archivo propio (`E2E_WO_STATE_FILE`), para que celular
 * reuse la entrada de compu.
 */
const STATE = process.env.E2E_WO_STATE_FILE || join(__dirname, '..', 'test-results', '.auth', 'work-orders-admin.json')
const STATE_MAX_AGE_MS = 20 * 60 * 1000
const DESKTOP = { width: 1280, height: 800 }
const SIGN_IN_TIMEOUT_MS = 120_000

function stateIsFresh(): boolean {
  if (!existsSync(STATE)) return false
  const file = statSync(STATE)
  return file.size > 0 && Date.now() - file.mtimeMs < STATE_MAX_AGE_MS
}

async function signIn(browser: Browser, baseURL: string): Promise<void> {
  if (E2E_MISSING_WO_ADMIN) throw new Error(E2E_MISSING_WO_ADMIN_REASON)
  const context = await browser.newContext({ viewport: DESKTOP })
  try {
    const page = await context.newPage()
    await page.goto(`${LEGACY}/login.php`)
    await page.locator('#username').fill(E2E_WO_ADMIN_USER)
    await page.locator('#password').fill(E2E_WO_ADMIN_PASSWORD)
    await page.locator('#js-login-btn').click()

    // Admin General: legacy muestra el selector de empresas (una tabla de a 10). Se le pide que las muestre todas y se
    // elige la fila de la empresa: su clic es el que firma el token con ese número.
    await expect(page.locator('#dt-dealers tbody tr').first(), 'legacy did not show the company selector: is E2E_WO_ADMIN_USER an Admin General?').toBeVisible({
      timeout: 60_000,
    })
    await page.evaluate(() => {
      const jq = (window as unknown as { $: (selector: string) => { DataTable(): { page: { len(n: number): { draw(): void } } } } }).$
      jq('#dt-dealers').DataTable().page.len(-1).draw()
    })
    const row = page.locator(`#tr_${E2E_WO_COMPANY_ID}`)
    await expect(row, `E2E_WO_COMPANY_ID=${E2E_WO_COMPANY_ID} is not a company the selector of legacy offers`).toHaveCount(1, { timeout: 30_000 })
    const company = (await row.locator('td').nth(3).innerText()).trim()
    await row.click()
    await expect(page).not.toHaveURL(/login\.php/, { timeout: 60_000 })

    // El salto a PRO, con el botón de la barra de legacy (lleva la empresa elegida en el token).
    await page.locator('a[href="/modulos/ttk/php/payroll_dashboard_sso.php"]').click({ timeout: 60_000 })
    const pro = new URL(baseURL).origin
    await page.waitForURL((url) => url.origin === pro && !url.pathname.startsWith('/auth') && !url.pathname.startsWith('/login'), {
      timeout: 60_000,
    })

    // Qué empresa quedó en la sesión, y si Nest la acepta para Work Orders.
    const me = await context.request.get(`${baseURL}/api/auth/me`)
    const meBody = (await me.json()) as { user?: { idDealerProvider?: number | null } }
    if (Number(meBody.user?.idDealerProvider) !== E2E_WO_COMPANY_ID) {
      throw new Error(`The session of PRO is in company ${meBody.user?.idDealerProvider}, not in ${E2E_WO_COMPANY_ID} (${company})`)
    }
    const lookups = await context.request.get(`${baseURL}/api/srs-kpis/work-orders/lookups/districts`)
    if (lookups.status() !== 200) {
      throw new Error(
        `Nest does not accept this session for Work Orders (${lookups.status()}): ${(await lookups.text()).slice(0, 200)}. ` +
          `E2E_WO_COMPANY_ID must be a provider company, chosen in the company selector of legacy`,
      )
    }
    mkdirSync(dirname(STATE), { recursive: true })
    await context.storageState({ path: STATE })
  } finally {
    await context.close()
  }
}

/** El `test` de los e2e de Work Orders: cada prueba arranca con la sesión del Admin General ya en la empresa elegida. */
export const test = base.extend({
  storageState: async ({ browser, baseURL }, provide, testInfo) => {
    if (!stateIsFresh()) {
      testInfo.setTimeout(testInfo.timeout + SIGN_IN_TIMEOUT_MS)
      await signIn(browser, baseURL ?? '')
    }
    await provide(STATE)
  },
})

export { expect }
