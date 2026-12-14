/**
 * Monthly Closing y Window Tint Closing — el camino entero (plans/plan-monthly-closing T7 y plans/plan-reporte-tint
 * T6), en 375×812 y 1280×800 (los dos proyectos de playwright.config.ts). Contra http://pro.srs.com local, con un
 * usuario de Auto Wax de `.env.e2e.local` que tenga «Los de Monthly Closing» (o Admin).
 *
 * Lo que recorre: menú → el reporte → All Dealers y el mes en el encabezado → la tabla con Total, Without dealer y la
 * línea de quincenas → el cartel de ayuda → el detalle de un dealer, donde cada solapa suma lo mismo que su columna
 * en la fila → Without dealer abre solo Payroll → Export baja el Excel con el nombre del reporte y el mes. En celular:
 * ninguna columna fija, el nombre del dealer entero (sin «…») y la página sin scroll de costado.
 */
import ExcelJS from 'exceljs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  E2E_MISSING_USER,
  E2E_MISSING_USER_REASON,
  login,
  noHorizontalScroll,
  openMobileMenuIfNeeded,
} from './helpers'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)

/** All Dealers y el mes, en el encabezado (compu) o en la hoja de filtros (celular). */
async function pickDealersAndMonth(page: Page, month: string) {
  const openFilters = page.getByRole('button', { name: 'Open filters' })
  const mobile = await openFilters.isVisible()
  if (mobile) await openFilters.click()
  const scope = mobile ? page.getByRole('dialog') : page.locator('header')

  const dealers = scope.getByRole('combobox').filter({ hasText: /Dealers/ })
  await expect(dealers).toBeVisible()
  if (!(await dealers.innerText()).includes('All Dealers')) {
    await dealers.click()
    // «All Dealers» es un botón arriba de la lista, no una opción (igual que en income-by-dealer-services.spec.ts).
    await page.getByRole('button', { name: /^All Dealers$/ }).click()
    await page.keyboard.press('Escape')
  }

  await scope.getByRole('combobox').filter({ hasText: /\b20\d\d\b|month/i }).click()
  await page.locator('[cmdk-input]').last().fill(month)
  await page.getByRole('option', { name: month, exact: true }).click()

  if (mobile) await page.getByRole('button', { name: 'Apply' }).click()
}

/**
 * Espera los datos del reporte: la línea de quincenas sale recién con la respuesta. Con All Dealers la consulta de lo
 * facturado (srs-kpi-billed-lines.ts) tarda ~10-30 s contra la copia local de PROD, más que los 15 s de cada `expect`
 * (tarea `monthly-closing-lento-local`, 12/11/2026). La fila de «cargando» también es un `tbody tr`: no sirve de señal.
 */
async function waitForClosingData(page: Page) {
  await expect(page.locator('main').getByText(/^Pay periods: /)).toBeVisible({ timeout: 90_000 })
}

async function openReport(page: Page, menuLabel: string) {
  await login(page)
  await openMobileMenuIfNeeded(page)
  const reports = page.getByRole('button', { name: /^Reports$/ })
  const link = page.getByRole('link', { name: menuLabel, exact: true })
  if (!(await link.isVisible().catch(() => false))) await reports.click()
  await link.click()
  await expect(page.getByRole('heading', { name: menuLabel })).toBeVisible()
}

/** El importe del Total de la solapa activa del detalle. */
async function tabTotal(dialog: Locator): Promise<string> {
  const text = await dialog.locator('[role="tabpanel"][data-state="active"]').innerText()
  return /Total\s+(-?\$[\d,]+\.\d{2})/.exec(text)?.[1] ?? 'no total'
}

async function openTab(dialog: Locator, name: string) {
  await dialog.getByRole('tab', { name }).click()
  // Cargado: con líneas trae «Total $…» (no alcanza la palabra sola: la tabla vacía mientras carga ya la tiene en los
  // encabezados); sin líneas, «No … in this month.».
  await expect(dialog.locator('[role="tabpanel"][data-state="active"]')).toContainText(
    /Total\s*-?\$[\d,]+\.\d{2}|No \w+ in (this month|these pay periods)/,
  )
}

/** En celular: ninguna celda fija a un costado y el nombre del dealer entero. */
async function mobileTableRules(page: Page, isMobile: boolean) {
  if (!isMobile) return
  const pinnedCells = await page.evaluate(
    () =>
      [...document.querySelectorAll('main td, main th')].filter((el) => {
        const s = getComputedStyle(el)
        return s.position === 'sticky' && (s.left !== 'auto' || s.right !== 'auto')
      }).length,
  )
  expect(pinnedCells, 'no pinned column on a phone').toBe(0)
  const cutNames = await page.evaluate(
    () =>
      [...document.querySelectorAll('main tbody tr td:first-child span')].filter(
        (s) => (s as HTMLElement).scrollWidth > (s as HTMLElement).clientWidth,
      ).length,
  )
  expect(cutNames, 'dealer names are not cut with «…» on a phone').toBe(0)
  await noHorizontalScroll(page)
}

test.describe.serial('Monthly Closing — full path', () => {
  test('table, help, dealer detail, Without dealer and Excel', async ({ page, isMobile }) => {
    await openReport(page, 'Monthly Closing')
    await pickDealersAndMonth(page, 'September 2026')
    await waitForClosingData(page)

    const main = page.locator('main')
    await expect(main.getByText('September 2026', { exact: false }).first()).toBeVisible()
    const rows = main.locator('tbody tr')
    await expect(rows.first()).toBeVisible()
    await expect(main.getByText(/^Pay periods: /)).toBeVisible()
    await expect(main.getByText('Total', { exact: true })).toBeVisible()
    await mobileTableRules(page, isMobile)

    await main.getByRole('button', { name: 'What each number counts' }).click()
    await expect(page.getByText(/^Expenses: every expense dated in the month/)).toBeVisible()
    await page.keyboard.press('Escape')

    // Detalle: cada solapa suma lo mismo que su columna en la fila (Dealer, Income, Payroll, Expenses, …).
    const row = rows.filter({ hasText: 'AutoNation Lexus of Palm Beach' })
    const [dealer, income, payroll, expenses] = (await row.locator('td').allInnerTexts()).map((c) => c.trim())
    await row.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: `${dealer} — September 2026` })).toBeVisible()
    await openTab(dialog, 'Income')
    expect(await tabTotal(dialog)).toBe(income)
    await openTab(dialog, 'Payroll')
    expect(await tabTotal(dialog)).toBe(payroll)
    await openTab(dialog, 'Expenses')
    if (expenses !== '$0.00') expect(await tabTotal(dialog)).toBe(expenses)
    await noHorizontalScroll(page)
    await dialog.getByRole('button', { name: 'Close' }).last().click()
    await expect(dialog).toBeHidden()

    const withoutDealer = main.getByRole('button', { name: /^Without dealer/ })
    if (await withoutDealer.isVisible()) {
      await withoutDealer.click()
      await expect(dialog.getByRole('tab')).toHaveCount(1)
      await expect(dialog.getByRole('tab', { name: 'Payroll' })).toBeVisible()
      await page.keyboard.press('Escape')
    }

    const download = page.waitForEvent('download')
    await main.getByRole('button', { name: 'Export' }).click()
    expect((await download).suggestedFilename()).toMatch(/^Monthly Closing 09-2026.*\.xlsx$/)
  })

  /**
   * Reunión con Juan 18/11, tema 6: el Window Tint Closing trae solo servicios con «tint», sin filas en rojo. Un dealer
   * → su detalle: Income y By service solo con «tint» y el mismo total que la fila; Payroll suma la fila → Export.
   */
  test('Window Tint Closing: only «tint» services, By service in the detail and the Excel', async ({ page, isMobile }) => {
    await openReport(page, 'Window Tint Closing')
    await pickDealersAndMonth(page, 'October 2026')
    await waitForClosingData(page)

    const main = page.locator('main')
    await expect(main.getByRole('columnheader', { name: /Vehicles/i })).toBeVisible()
    await expect(main.getByRole('columnheader', { name: /Accident/i })).toHaveCount(0)
    await mobileTableRules(page, isMobile)

    await main.getByRole('button', { name: 'What each column counts' }).click()
    // 7 columnas y la línea de «By pay period» (plans/plan-monthly-closing-quincena).
    await expect(page.locator('[data-radix-popper-content-wrapper] li')).toHaveCount(8)
    await expect(page.getByText(/^Income: only the services with «tint» in their name/)).toBeVisible()
    await expect(page.getByText(/without the piecework of services that do not have «tint» in their name/)).toBeVisible()
    await page.keyboard.press('Escape')

    // Ya no hay dealers en rojo ni la nota.
    await expect(main.locator('tbody tr .text-destructive')).toHaveCount(0)

    // Un dealer fijo con Income y Payroll (el primero de la lista puede tener Payroll $0, y su solapa no trae Total).
    // Nissan Miami es el que antes traía PDI en el Income.
    const row = main.locator('tbody tr').filter({ hasText: 'AutoNation Nissan Miami' })
    const [dealer, , income, payroll] = (await row.locator('td').allInnerTexts()).map((c) => c.trim())
    await row.click()

    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: `${dealer} — October 2026` })).toBeVisible()
    await expect(dialog.getByRole('tab')).toHaveText(['Income', 'By service', 'Payroll', 'Expenses'])
    const activePanel = dialog.locator('[role="tabpanel"][data-state="active"]')
    const servicesHaveTint = async (column: number) => {
      const services = await activePanel.locator(`tbody tr td:nth-child(${column})`).allInnerTexts()
      expect(services.length).toBeGreaterThan(0)
      expect(services.filter((s) => !/tint/i.test(s))).toEqual([])
    }

    await openTab(dialog, 'Income')
    expect(await tabTotal(dialog)).toBe(income)
    await servicesHaveTint(5)
    await expect(activePanel.locator('tbody tr.text-destructive')).toHaveCount(0)

    await openTab(dialog, 'By service')
    await expect(activePanel.getByRole('columnheader')).toHaveText([/Department/, /Service/, /Vehicles/, /Amount/])
    expect(await tabTotal(dialog)).toBe(income)
    await servicesHaveTint(2)

    await openTab(dialog, 'Payroll')
    expect(await tabTotal(dialog)).toBe(payroll)
    await noHorizontalScroll(page)
    await dialog.getByRole('button', { name: 'Close' }).last().click()
    await expect(dialog).toBeHidden()

    const download = page.waitForEvent('download')
    await main.getByRole('button', { name: 'Export' }).click()
    expect((await download).suggestedFilename()).toMatch(/^Window Tint Closing 10-2026.*\.xlsx$/)
  })

  /**
   * plans/plan-wtc-by-service-tinteros (T5), noviembre 2026 en la copia del 04/12, Southern 441 Toyota: abre un servicio
   * → sus tinteros suman la fila → el combo muestra la lista sin escribir → elige un tintero → ningún desglose, el Total
   * es el suyo y dice «Only …» → la X vuelve el Total y el servicio abierto se ve abierto otra vez.
   */
  test('Window Tint Closing › By service: each service opens in its tinters, the combo and the X', async ({ page, isMobile }) => {
    await openReport(page, 'Window Tint Closing')
    await pickDealersAndMonth(page, 'November 2026')
    await waitForClosingData(page)

    const main = page.locator('main')
    const row = main.locator('tbody tr').filter({ hasText: 'Southern 441 Toyota' })
    const [, , income] = (await row.locator('td').allInnerTexts()).map((c) => c.trim())
    await row.click()
    const dialog = page.getByRole('dialog')
    await openTab(dialog, 'By service')
    const panel = dialog.locator('[role="tabpanel"][data-state="active"]')
    expect(await tabTotal(dialog)).toBe(income)
    await expect(panel.getByText(/^Click a service to see what each tinter did\./)).toBeVisible()

    const open2w = panel.getByRole('button', { name: 'Show tinters of Window Tint - 2W' })
    await open2w.click()
    await expect(panel.getByRole('button', { name: 'Hide tinters of Window Tint - 2W' })).toHaveAttribute('aria-expanded', 'true')
    const tinterRows = panel.getByTestId('closing-service-tinter')
    await expect(tinterRows).toHaveCount(4)
    const rowAmount = (await panel.locator('tbody tr').filter({ hasText: 'Window Tint - 2W' }).first().locator('td').last().innerText()).trim()
    const tinterAmounts = (await tinterRows.locator('td:last-child').allInnerTexts()).map((s) => Math.round(Number(s.replace(/[$,]/g, '')) * 100))
    expect(`$${(tinterAmounts.reduce((a, c) => a + c, 0) / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`).toBe(rowAmount)
    await expect(tinterRows.first()).toContainText('PL Cleaning Service LLC (Luana de Souza)')

    if (isMobile) {
      // Nada fijo de costado, ningún nombre cortado con «…» y la página sin scroll de costado.
      const pinned = await page.evaluate(
        () =>
          [...document.querySelectorAll('[role="dialog"] td, [role="dialog"] th')].filter((el) => {
            const s = getComputedStyle(el)
            return s.position === 'sticky' && (s.left !== 'auto' || s.right !== 'auto')
          }).length,
      )
      expect(pinned, 'no pinned column on a phone').toBe(0)
      const cut = await page.evaluate(
        () =>
          [...document.querySelectorAll('[data-testid="closing-service-tinter"] td:first-child span span')].filter(
            (s) => (s as HTMLElement).scrollWidth > (s as HTMLElement).clientWidth,
          ).length,
      )
      expect(cut, 'tinter names are not cut with «…» on a phone').toBe(0)
      await noHorizontalScroll(page)
    }

    // Vehicles y Amount de cada tintero, debajo de sus encabezados: al principio y con la tabla deslizada hasta la
    // derecha (en celular la tabla se desliza de costado; review de código, MEDIO 3).
    const misaligned = async () =>
      page.evaluate(() => {
        const panel = document.querySelector('[role="dialog"] [role="tabpanel"][data-state="active"]')!
        const heads = [...panel.querySelectorAll('thead th')]
        const [vh, ah] = heads.slice(-2).map((th) => th.getBoundingClientRect())
        const bad: string[] = []
        for (const tr of panel.querySelectorAll('[data-testid="closing-service-tinter"]')) {
          const [, v, a] = [...tr.querySelectorAll('td')].map((td) => td.getBoundingClientRect())
          if (Math.abs(v.left - vh.left) > 2 || Math.abs(v.right - vh.right) > 2) bad.push(`vehicles ${v.left}-${v.right} vs ${vh.left}-${vh.right}`)
          if (Math.abs(a.left - ah.left) > 2 || Math.abs(a.right - ah.right) > 2) bad.push(`amount ${a.left}-${a.right} vs ${ah.left}-${ah.right}`)
        }
        return bad
      })
    expect(await misaligned()).toEqual([])
    await page.evaluate(() => {
      const scroller = document.querySelector('[role="dialog"] [role="tabpanel"][data-state="active"] table')!.parentElement!
      scroller.scrollLeft = scroller.scrollWidth
    })
    await expect.poll(misaligned).toEqual([])

    // El combo: la lista entera sin escribir.
    await panel.getByRole('combobox').filter({ hasText: 'All tinters' }).click()
    const tyler = page.getByRole('option', { name: /Tyler Jorgensen/ })
    await expect(tyler).toBeVisible()
    expect(await page.getByRole('option').count()).toBeGreaterThanOrEqual(4)
    await tyler.click()

    await expect(tinterRows).toHaveCount(0)
    await expect(panel.getByRole('button', { name: /Show tinters of|Hide tinters of/ })).toHaveCount(0)
    await expect(panel.getByText('Only Tyler Jorgensen')).toBeVisible()
    expect(await tabTotal(dialog)).toBe('$869.00')
    await expect(panel.getByText(/^Click a service to see what each tinter did\./)).toHaveCount(0)

    await panel.getByRole('button', { name: 'Clear selected employee' }).click()
    expect(await tabTotal(dialog)).toBe(income)
    await expect(panel.getByRole('button', { name: 'Hide tinters of Window Tint - 2W' })).toHaveAttribute('aria-expanded', 'true')
    await expect(tinterRows).toHaveCount(4)
  })

  /**
   * Una columna oculta con el tableId viejo no se aplica, y ningún encabezado de las cuatro solapas del modal ofrece
   * «Hide column».
   */
  test('Window Tint Closing › By service: no column can be hidden, an old hidden Service comes back', async ({ page }) => {
    await page.addInitScript(() => {
      window.localStorage.setItem('datatable.v1.monthly-closing-detail-by-service.cols', '{"service":false}')
      window.localStorage.setItem('datatable.v1.monthly-closing-detail-income.cols', '{"service":false}')
    })
    await openReport(page, 'Window Tint Closing')
    await pickDealersAndMonth(page, 'November 2026')
    await waitForClosingData(page)
    await page.locator('main tbody tr').filter({ hasText: 'Southern 441 Toyota' }).click()
    const dialog = page.getByRole('dialog')
    await openTab(dialog, 'By service')
    const panel = dialog.locator('[role="tabpanel"][data-state="active"]')
    await expect(panel.getByRole('columnheader')).toHaveText([/Department/, /Service/, /Vehicles/, /Amount/])
    await expect(panel.getByRole('button', { name: 'Show tinters of Window Tint - 2W' })).toBeVisible()
    for (const tab of ['By service', 'Income', 'Payroll', 'Expenses']) {
      await openTab(dialog, tab)
      if (tab === 'Income') await expect(panel.getByRole('columnheader', { name: /Service/ })).toBeVisible()
      const headers = panel.getByRole('columnheader')
      for (let i = 0; i < (await headers.count()); i++) {
        const button = headers.nth(i).getByRole('button').first()
        if (!(await button.isVisible().catch(() => false))) continue
        await button.click()
        await expect(page.getByRole('menuitem', { name: 'Hide column' }), `${tab}, column ${i + 1}`).toHaveCount(0)
        await page.keyboard.press('Escape')
      }
    }
  })

  /**
   * Cambio de alcance del 10/12 (plans/plan-wtc-by-service-tinteros §5.5): Monthly Closing › un dealer › By service,
   * Total = la fila; TTK en una fila sin vehículos; sin combo ni flecha; el cartel con la línea nueva; el Excel con la
   * hoja; un dealer sin Income, By service vacío con Total $0.00.
   */
  test('Monthly Closing › By service: rows of the dealer, TTK without vehicles, empty with Total $0.00', async ({ page, isMobile }) => {
    await openReport(page, 'Monthly Closing')
    await pickDealersAndMonth(page, 'November 2026')
    await waitForClosingData(page)
    const main = page.locator('main')

    await main.getByRole('button', { name: 'What each number counts' }).click()
    // 4 y la línea de «By pay period» (plans/plan-monthly-closing-quincena).
    await expect(page.locator('[data-radix-popper-content-wrapper] li')).toHaveCount(5)
    await expect(page.getByText(/^By service \(in each dealer's detail\): one row per service of the work orders/)).toBeVisible()
    await page.keyboard.press('Escape')

    const row = main.locator('tbody tr').filter({ hasText: 'AutoNation Mercedes-Benz of Pompano' })
    const [, income] = (await row.locator('td').allInnerTexts()).map((c) => c.trim())
    await row.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('tab')).toHaveText(['Income', 'By service', 'Payroll', 'Expenses'])
    await openTab(dialog, 'By service')
    const panel = dialog.locator('[role="tabpanel"][data-state="active"]')
    expect(await tabTotal(dialog)).toBe(income)
    const ttk = panel.locator('tbody tr').filter({ hasText: 'TTK invoices' })
    await expect(ttk.locator('td').nth(2)).toHaveText('—')
    // El único combo es «Rows» de la tabla: ninguno de tinteros.
    await expect(panel.getByRole('combobox').filter({ hasText: 'All tinters' })).toHaveCount(0)
    await expect(panel.getByRole('button', { name: /Show tinters of/ })).toHaveCount(0)
    await expect(panel.getByText(/^Click a service to see what each tinter did\./)).toHaveCount(0)
    if (isMobile) await noHorizontalScroll(page)
    await dialog.getByRole('button', { name: 'Close' }).last().click()
    await expect(dialog).toBeHidden()

    // Auto Wax Office: entra por sus Expenses; By service vacío y Total $0.00.
    await main.locator('tbody tr').filter({ hasText: 'Auto Wax Office' }).click()
    await openTab(dialog, 'By service')
    await expect(panel.getByText('No services in this month.')).toBeVisible()
    expect(await tabTotal(dialog)).toBe('$0.00')
    await dialog.getByRole('button', { name: 'Close' }).last().click()

    const download = page.waitForEvent('download')
    await main.getByRole('button', { name: 'Export' }).click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/^Monthly Closing 11-2026.*\.xlsx$/)
    const wb = new ExcelJS.Workbook()
    await wb.xlsx.readFile(await file.path())
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Report Info', 'Summary', 'By service', 'Income', 'Payroll', 'Expenses'])
  })

  /**
   * plans/plan-monthly-closing-quincena T4: noviembre → «By pay period» prendido tilda las dos quincenas que terminan en
   * noviembre y Payroll da igual que el mes → se cambian por dos que cruzan de mes (10/16–10/30 y 10/31–11/15) → el
   * subtítulo y la línea «Pay periods» → el detalle con «2 pay periods» y la columna «Pay period» en Expenses → Export
   * con las fechas en el nombre → el cartel con la línea nueva → Window Tint Closing sigue con las mismas → apagar
   * vuelve a noviembre. En celular, el switch y el combo en la hoja de filtros, sin scroll de costado.
   */
  test('By pay period: switch, pay periods across months, detail, Excel and back to the month', async ({ page, isMobile }) => {
    await openReport(page, 'Monthly Closing')
    await pickDealersAndMonth(page, 'November 2026')
    await waitForClosingData(page)
    const main = page.locator('main')
    const monthPayroll = /Payroll:\s*(-?\$[\d,]+\.\d{2})/.exec(await main.getByText(/^Total$/).locator('..').innerText())?.[1]

    /** El header (compu) o la hoja de filtros (celular), abierta. */
    const filters = async () => {
      if (isMobile) {
        // Por el proyecto, no por lo que se ve: recién navegado, el menú lateral puede estar cerrándose.
        const openFilters = page.getByRole('button', { name: 'Open filters' })
        await expect(openFilters).toBeVisible()
        await openFilters.click()
        const sheet = page.getByRole('dialog')
        await noHorizontalScroll(page)
        return { scope: sheet, done: () => sheet.getByRole('button', { name: 'Apply' }).click() }
      }
      return { scope: page.locator('header'), done: async () => undefined }
    }

    let f = await filters()
    await f.scope.getByRole('switch', { name: 'By pay period' }).click()
    if (isMobile) await expect(f.scope.getByText('Pay periods', { exact: true })).toBeVisible()
    const combo = f.scope.getByRole('combobox').filter({ hasText: /pay period|\d\d\/\d\d\/\d{4}/ })
    await expect(combo).toHaveText(/2 pay periods/)
    await f.done()

    await expect(main.getByText(/^2 pay periods ·/)).toBeVisible()
    await expect(main.getByText('Pay periods: 10/31/2026 – 11/15/2026, 11/16/2026 – 11/30/2026')).toBeVisible({ timeout: 90_000 })
    const totalLine = main.getByText(/^Total$/).locator('..')
    await expect(totalLine).toContainText(`Payroll: ${monthPayroll}`, { timeout: 90_000 })

    // Dos que cruzan de mes.
    f = await filters()
    await f.scope.getByRole('combobox').filter({ hasText: /2 pay periods/ }).click()
    await page.getByRole('option', { name: '11/16/2026 – 11/30/2026' }).click()
    await page.getByRole('option', { name: '10/16/2026 – 10/30/2026' }).click()
    await page.keyboard.press('Escape')
    await f.done()
    await expect(main.getByText('Pay periods: 10/16/2026 – 10/30/2026, 10/31/2026 – 11/15/2026')).toBeVisible({ timeout: 90_000 })
    await expect(main.locator('tbody tr').first()).toBeVisible()
    await mobileTableRules(page, isMobile)

    const row = main.locator('tbody tr').filter({ hasText: 'AutoNation Lexus of Palm Beach' })
    const [dealer, income, payroll] = (await row.locator('td').allInnerTexts()).map((c) => c.trim())
    await row.click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading', { name: `${dealer} — 2 pay periods` })).toBeVisible()
    await openTab(dialog, 'Income')
    expect(await tabTotal(dialog)).toBe(income)
    await openTab(dialog, 'Payroll')
    expect(await tabTotal(dialog)).toBe(payroll)
    await openTab(dialog, 'Expenses')
    await expect(dialog.locator('[role="tabpanel"][data-state="active"]').getByRole('columnheader').first()).toHaveText(/Pay period/)
    await noHorizontalScroll(page)
    await dialog.getByRole('button', { name: 'Close' }).last().click()
    await expect(dialog).toBeHidden()

    const download = page.waitForEvent('download')
    await main.getByRole('button', { name: 'Export' }).click()
    expect((await download).suggestedFilename()).toMatch(/^Monthly Closing 10-16-2026 to 11-15-2026.*\.xlsx$/)

    await main.getByRole('button', { name: 'What each number counts' }).click()
    await expect(page.getByText(/^With «By pay period», the chosen pay periods replace the month/)).toBeVisible()
    await page.keyboard.press('Escape')

    // Window Tint Closing: el switch y las quincenas siguen puestos.
    await openMobileMenuIfNeeded(page)
    const link = page.getByRole('link', { name: 'Window Tint Closing', exact: true })
    if (!(await link.isVisible().catch(() => false))) await page.getByRole('button', { name: /^Reports$/ }).click()
    await link.click()
    await expect(main.getByText('Pay periods: 10/16/2026 – 10/30/2026, 10/31/2026 – 11/15/2026')).toBeVisible({ timeout: 90_000 })

    // Apagar vuelve a noviembre.
    f = await filters()
    await f.scope.getByRole('switch', { name: 'By pay period' }).click()
    await f.done()
    await expect(main.getByText(/^November 2026 ·/)).toBeVisible()
    await waitForClosingData(page)
  })
})
