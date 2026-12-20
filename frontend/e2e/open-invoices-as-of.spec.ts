/**
 * Reports › Open Invoices: el «As of» acepta cualquier día que no sea futuro (plans/plan-wo-not-invoiced-y-bug-buscador-recurring,
 * parte D; pedido de Tammy, Auto Wax, 18/12/2026; antes, solo domingos). Abre en el último domingo, el calendario deja
 * elegir un día de semana y no un día futuro, y el reporte se recarga con esa fecha. En 375×812 y 1280×800 (los dos
 * proyectos de playwright.config.ts), contra http://pro.srs.com local con el usuario de `.env.e2e.local`.
 *
 * El Excel con un día de semana lo prueba `open-invoices.service.spec.ts` (backend): exportarlo acá grabaría una foto.
 */
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, login, noHorizontalScroll, pickOneDealer } from './helpers'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)

/** Hoy en Nueva York, como `todayNyYmd` de la app. */
function todayNy(): Date {
  const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
  const [y, m, d] = ymd.split('-').map(Number)
  return new Date(y, m - 1, d)
}
const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const mdy = (d: Date) => `${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getDate()).padStart(2, '0')}/${d.getFullYear()}`
/** `data-day` de react-day-picker: M/D/YYYY, sin ceros. */
const dataDay = (d: Date) => `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`

async function asOfScope(page: Page) {
  const openFilters = page.getByRole('button', { name: 'Open filters' })
  const mobile = await openFilters.isVisible()
  if (mobile) await openFilters.click()
  return { mobile, scope: mobile ? page.getByRole('dialog') : page.locator('header') }
}

test('Open Invoices: opens on the last Sunday, a weekday can be picked, a future day cannot', async ({ page }) => {
  test.setTimeout(300_000)
  const today = todayNy()
  const lastSunday = new Date(today)
  lastSunday.setDate(today.getDate() - today.getDay())
  // Un día de semana entre el último domingo y hoy, en el mismo mes (el calendario abre en el mes del domingo).
  const weekday = new Date(today)
  if (weekday.getDay() === 0) weekday.setDate(weekday.getDate() - 1)
  test.skip(weekday.getMonth() !== lastSunday.getMonth(), 'No weekday of this month before today yet')
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)

  await login(page)
  await page.goto('/reports/open-invoices')
  await expect(page.getByRole('heading', { name: 'Open Invoices' })).toBeVisible()
  // Sin dealer elegido la pantalla no pide nada; con uno, el reporte corre rápido en la copia.
  await pickOneDealer(page)

  const { mobile, scope } = await asOfScope(page)
  const trigger = scope.getByRole('button', { name: /\d{2}\/\d{2}\/\d{4}/ }).first()
  await expect(trigger).toHaveText(mdy(lastSunday))

  await trigger.click()
  const picker = page.locator('[data-slot="popover-content"]').last()
  const day = (d: Date) => picker.locator(`td:not(.rdp-outside) > button[data-day="${dataDay(d)}"]`)
  await expect(day(weekday)).toBeEnabled()
  if (tomorrow.getMonth() === today.getMonth()) await expect(day(tomorrow)).toBeDisabled()

  // El reporte con todos los dealers tarda en la copia local (más de un minuto): se espera el pedido con la fecha y
  // después su respuesta, con tiempo.
  const asked = page.waitForRequest((r) => r.url().includes('/billing/open-invoices?') && r.url().includes(`asOf=${ymd(weekday)}`))
  await day(weekday).click()
  await expect(trigger).toHaveText(mdy(weekday))
  if (mobile) await page.getByRole('button', { name: 'Apply' }).click()
  const response = await (await asked).response()
  expect(response?.status()).toBe(200)
  await expect(page.locator('main').getByText('Total').first()).toBeVisible()
  await noHorizontalScroll(page)
})
