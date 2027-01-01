/**
 * Work Orders, la lista (plans/plan-wo-v0-e1-lista, C9): el camino entero del usuario, en compu y en celular (375 px),
 * con el Chromium de Playwright y la sesión del Admin General (`work-orders-session.ts`).
 *
 * - Entrar por el menú **sin documento nuevo**; sin dealer, el cartel y ningún pedido de lista.
 * - Elegir dealers: la lista y las tarjetas; un filtro con Enter y su X; el detalle de una fila; Print WO.
 * - Clic en el VIN de una fila, con un Status y «Filter date by Completed» puestos: el chip «VIN …», y con su X **la
 *   misma lista de antes**, con su rango y sus filtros.
 *
 * No lee ni escribe la base: las WO salen de lo que responde la propia pantalla (la empresa de `E2E_WO_COMPANY_ID` tiene
 * que tener WO abiertas y alguna Completed en los últimos meses). Solo lee, salvo la fila de ingreso que deja legacy al
 * entrar (lo autoriza Ignacio al pedir el control).
 *
 * - Las ventanas de una WO (T9): el detalle con su pedido, el historial y los daños siempre; el mapa, las fotos y los
 *   adjuntos, si alguna WO cargada los tiene (si no, queda anotado en el reporte como no cubierto).
 * - El aviso «services added» (T10), si la empresa tiene alguno; y el refresco, con el reloj del navegador adelantado.
 *
 * Todavía sin cubrir acá: las encuestas (su PHP, `wo-surveys.php`, llega con T4), los Service Reminders y las
 * repeticiones (dependen de datos del día), y el VIN corto que es parte de otro (hace falta buscarlo en la base).
 */
import type { Locator, Page, Request } from '@playwright/test'

import {
  E2E_MISSING_WO_ADMIN,
  E2E_MISSING_WO_ADMIN_REASON,
  addDays,
  dealersComboReady,
  filtersScope,
  mdy,
  noHorizontalScroll,
  openMobileMenuIfNeeded,
  setAllDealers,
} from './helpers'
import { expect, test } from './work-orders-session'

test.skip(E2E_MISSING_WO_ADMIN, E2E_MISSING_WO_ADMIN_REASON)

const ROUTE = '/work-orders'
const LIST = '/api/srs-kpis/work-orders/list'
const SUMMARY = '/api/srs-kpis/work-orders/summary'
const WO_PDF = '/api/srs/php/api/payroll/wo-pdf.php'
const HEADER_KEY = 'srs.workOrders.header'
const SELECT_DEALER = 'Select a dealer to see its work orders'
const COMPLETED = 7

const WO_API = '/api/srs-kpis/work-orders'
const NOTICES = `${WO_API}/notices`
const CONFIG = `${WO_API}/config`

type Row = {
  id: number
  idCar: number
  vin: string
  fullNro: string
  statusId: number
  statusDate: string | null
  lat: number | null
  lng: number | null
  photosCount: number
  attachmentsCount: number
  hasSurvey: boolean
}
type ListBody = { dealerIds: number[]; offset?: number; limit?: number } & Record<string, unknown>

const bodyOf = (request: Request) => request.postDataJSON() as ListBody
const isList = (request: Request) => request.method() === 'POST' && new URL(request.url()).pathname === LIST

/** La próxima respuesta de la lista (primera tanda) cuyo pedido cumple `match`; devuelve el pedido y las filas. */
async function nextList(page: Page, match: (body: ListBody) => boolean, act: () => Promise<void>): Promise<{ body: ListBody; rows: Row[] }> {
  const [response] = await Promise.all([
    page.waitForResponse((r) => isList(r.request()) && (bodyOf(r.request()).offset ?? 0) === 0 && match(bodyOf(r.request())), { timeout: 90_000 }),
    act(),
  ])
  expect(response.status(), 'the list answers 200').toBe(200)
  const data = (await response.json()) as { rows: Row[]; hasMore: boolean }
  return { body: bodyOf(response.request()), rows: data.rows }
}

/** La pantalla ya está: en celular, con el menú cerrado y el botón de filtros de la barra a la vista. */
async function screenReady(page: Page) {
  await expect(page.locator('main h1').first()).toHaveText('Work Orders', { timeout: 60_000 })
  if ((page.viewportSize()?.width ?? 1280) < 768) await expect(page.getByRole('button', { name: 'Open filters' })).toBeVisible({ timeout: 30_000 })
}

/** Tilda o destilda todos los dealers de la barra (en celular, dentro de la hoja de filtros) y la confirma. */
async function chooseAllDealers(page: Page, checked: boolean) {
  const header = await filtersScope(page)
  await setAllDealers(page, header.scope, checked)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-slot="popover-content"]')).toHaveCount(0)
  await header.apply()
}

/** El panel de filtros de la pantalla (arranca cerrado). */
async function openFilterPanel(page: Page) {
  const vin = page.locator('#wo-filter-vin')
  if (!(await vin.isVisible().catch(() => false))) await page.getByRole('button', { name: /^Filters/ }).first().click()
  await expect(vin).toBeVisible()
}

const tableRows = (page: Page): Locator => page.locator('main table tbody tr').filter({ has: page.locator('[data-testid="wo-vin"]') })
const rowOf = (page: Page, fullNro: string): Locator => tableRows(page).filter({ hasText: fullNro }).first()

const isMobile = (page: Page) => (page.viewportSize()?.width ?? 1280) < 768

/** Despliega los íconos de una fila: con el mouse, al pasar por «View icons»; con el dedo, al tocarlo. */
async function openRowIcons(page: Page, fullNro: string): Promise<Locator> {
  const trigger = rowOf(page, fullNro).getByRole('button', { name: /^View icons/ })
  await trigger.scrollIntoViewIfNeeded()
  if (isMobile(page)) await trigger.click()
  else await trigger.hover()
  const icons = page.getByTestId('wo-row-icons')
  await expect(icons).toBeVisible()
  return icons
}

/** Los WO # a la vista, en orden. */
async function shownNumbers(page: Page, expected: Row[]) {
  await expect(tableRows(page)).toHaveCount(expected.length, { timeout: 60_000 })
  for (const [i, row] of expected.slice(0, 5).entries()) await expect(tableRows(page).nth(i)).toContainText(row.fullNro)
}

/**
 * Volver a una lista que ya se vio: las mismas filas. Dentro del minuto sale de la memoria sin otro pedido
 * (`staleTime` de `lib/providers/query-provider.tsx`); si pasó más, el pedido que sale tiene que ser el mismo de antes.
 */
async function backToList(page: Page, before: { body: ListBody; rows: Row[] }, act: () => Promise<void>) {
  const asked: ListBody[] = []
  const note = (r: Request) => {
    if (isList(r) && (bodyOf(r).offset ?? 0) === 0) asked.push(bodyOf(r))
  }
  page.on('request', note)
  await act()
  await shownNumbers(page, before.rows)
  page.off('request', note)
  for (const body of asked) expect(body).toEqual(before.body)
}

test.describe('Work Orders — la lista', () => {
  test('se entra por el menú sin pedir un documento; sin dealer se ve el cartel y no sale ningún pedido de lista', async ({ page }) => {
    await page.goto('/issues')
    await expect(page.locator('main')).toBeVisible({ timeout: 60_000 })

    let documents = 0
    page.on('request', (r) => {
      if (r.resourceType() === 'document' && r.frame() === page.mainFrame()) documents += 1
    })
    await page.locator('aside').first().evaluate((el) => el.setAttribute('data-e2e-frame', 'same'))

    // El ítem «Work Orders» del menú lleva a la pantalla real (la maqueta ya no está en el menú).
    const link = page.locator(`a[href="${ROUTE}"]:visible`).first()
    await expect(async () => {
      await openMobileMenuIfNeeded(page)
      await link.click({ timeout: 5_000 })
    }).toPass({ timeout: 45_000 })
    await expect(page).toHaveURL(new RegExp(`${ROUTE}$`), { timeout: 60_000 })
    await screenReady(page)
    expect(documents, 'the menu asked for a new document (the page reloaded)').toBe(0)
    await expect(page.locator('aside[data-e2e-frame="same"]'), 'the frame was mounted again').toHaveCount(1)
    await expect(page.locator(`a[href^="/components/work-orders-mock"]`)).toHaveCount(0)

    // Sin dealer elegido: el cartel aprobado.
    await chooseAllDealers(page, false)
    await expect(page.getByText(SELECT_DEALER)).toBeVisible({ timeout: 30_000 })

    // Recargando sin dealer, la pantalla no pide la lista ni el resumen.
    const asked: string[] = []
    page.on('request', (r) => {
      const path = new URL(r.url()).pathname
      if (path === LIST || path === SUMMARY) asked.push(path)
    })
    await page.reload()
    await screenReady(page)
    await expect(page.getByText(SELECT_DEALER)).toBeVisible({ timeout: 30_000 })
    await page.waitForTimeout(1_500)
    expect(asked, 'with no dealer selected the screen asked for the list').toEqual([])
    await noHorizontalScroll(page)
  })

  test('con dealers: la lista y las tarjetas, un filtro con Enter y su X, el detalle y Print WO', async ({ page }) => {
    await page.goto(ROUTE)
    await page.evaluate((key) => window.localStorage.removeItem(key), HEADER_KEY)
    await page.goto(ROUTE)
    await screenReady(page)
    await chooseAllDealers(page, false)
    await expect(page.getByText(SELECT_DEALER)).toBeVisible({ timeout: 30_000 })

    // Se eligen todos los dealers: sale la vista por defecto («lo abierto y lo de hoy»), sin rango.
    const summary = page.waitForResponse((r) => new URL(r.url()).pathname === SUMMARY && r.status() === 200, { timeout: 90_000 })
    const first = await nextList(page, (b) => b.dealerIds.length > 0, () => chooseAllDealers(page, true))
    expect(Object.keys(first.body).sort(), 'the first request carries only the dealers and the page').toEqual(['dealerIds', 'limit', 'offset'])
    expect(first.body.limit).toBe(25)
    expect(first.rows.length, 'the company of the session has no open work orders: pick another E2E_WO_COMPANY_ID').toBeGreaterThan(0)
    await shownNumbers(page, first.rows)

    // Las tarjetas: la cantidad de todo el filtro (no de la tanda) y el total.
    const totals = (await (await summary).json()) as { count: number; total: number | null }
    expect(totals.count).toBeGreaterThanOrEqual(first.rows.length)
    await expect(page.getByText(new RegExp(`${totals.count.toLocaleString('en-US')}\\s*work orders`)).first()).toBeVisible()
    if (totals.total !== null) await expect(page.locator('main').getByText('Total', { exact: true }).first()).toBeVisible()
    // Ningún id interno a la vista: la WO se muestra por su número.
    await expect(rowOf(page, first.rows[0].fullNro)).not.toContainText(String(first.rows[0].id))

    // ---- Un filtro de texto: se aplica con Enter, no al escribir.
    const target = first.rows[0]
    await openFilterPanel(page)
    const wo = page.locator('#wo-filter-wo')
    let typedRequests = 0
    const count = (r: Request) => {
      if (isList(r)) typedRequests += 1
    }
    page.on('request', count)
    await wo.pressSequentially(target.fullNro, { delay: 20 })
    await page.waitForTimeout(800)
    expect(typedRequests, 'typing asked for the list before Enter').toBe(0)
    page.off('request', count)

    const filtered = await nextList(page, (b) => b.wo === target.fullNro, () => wo.press('Enter'))
    expect(filtered.rows.map((r) => r.fullNro)).toContain(target.fullNro)
    for (const row of filtered.rows) expect(row.fullNro).toContain(target.fullNro)
    await shownNumbers(page, filtered.rows)
    await expect(page.getByText(`WO #: ${target.fullNro}`)).toBeVisible()

    // La X del buscador borra el texto, vuelve la lista de antes y deja el cursor en el campo.
    await backToList(page, first, () => wo.locator('xpath=..').getByRole('button', { name: 'Clear search' }).click())
    await expect(wo).toHaveValue('')
    await expect(wo).toBeFocused()
    await expect(page.getByText(`WO #: ${target.fullNro}`)).toHaveCount(0)

    // ---- El detalle de la fila, debajo de la fila.
    const row = rowOf(page, target.fullNro)
    await row.getByRole('button', { name: 'Show details' }).click()
    const detail = page.locator('[data-testid="wo-detail"]').first()
    await expect(detail).toBeVisible()
    await expect(detail.getByRole('button', { name: 'View log' })).toBeVisible()
    await expect(detail.getByText('Services and invoices')).toBeVisible()
    await row.getByRole('button', { name: 'Hide details' }).click()
    await expect(page.locator('[data-testid="wo-detail"]')).toHaveCount(0)

    // ---- El «⋯» se abre con clic: pasar el mouse por arriba no lo abre.
    const actions = row.getByRole('button', { name: 'Actions', exact: true })
    await actions.scrollIntoViewIfNeeded()
    const print = page.getByRole('menuitem', { name: 'Print WO' })
    if (!isMobile(page)) {
      await actions.hover()
      await page.waitForTimeout(500)
      await expect(print).toHaveCount(0)
    }
    await actions.click()
    await expect(print).toBeVisible()

    // Print WO: la pestaña se abre en el clic y recibe el PDF; el pedido dice de qué pantalla viene.
    const fromScreen: string[] = []
    page.on('download', (d) => fromScreen.push(d.suggestedFilename()))
    const [tab, pdf] = await Promise.all([
      page.context().waitForEvent('page'),
      page.waitForRequest((r) => new URL(r.url()).pathname === WO_PDF, { timeout: 60_000 }),
      print.click(),
    ])
    expect(pdf.postDataJSON()).toEqual({ idInvoice: target.id, screen: 'work-orders' })
    let inTab: string | null = null
    tab.on('download', (d) => (inTab = d.suggestedFilename()))
    await expect
      .poll(() => (inTab ? `download ${inTab}` : tab.url()), { timeout: 60_000, message: 'the PDF reaches the new tab' })
      .toMatch(/^blob:|^download .*\.pdf$/)
    await tab.close()
    expect(fromScreen, 'the screen itself downloaded the PDF').toEqual([])
    await noHorizontalScroll(page)
  })

  /**
   * La pestaña quedaba colgada (30/12/2026): sin filas, la tabla recibía un `[]` nuevo en cada dibujo, TanStack lo
   * tomaba como datos nuevos y volvía a la primera página, la tabla común lo avisaba como un cambio de «Rows» y la
   * pantalla se redibujaba con otro `[]`. Dentro de un clic React dibuja en el momento: el ciclo no soltaba el hilo.
   */
  test('cambiar los dealers con la pantalla abierta no cuelga y actualiza la lista', async ({ page }) => {
    await page.goto(ROUTE)
    await page.evaluate((key) => window.localStorage.removeItem(key), HEADER_KEY)
    await page.goto(ROUTE)
    await screenReady(page)
    await chooseAllDealers(page, false)
    await expect(page.getByText(SELECT_DEALER)).toBeVisible({ timeout: 30_000 })

    /** Tilda en el combo el primer dealer que no está tildado y cierra el combo con Escape. */
    const tickOneMore = async () => {
      const header = await filtersScope(page)
      await (await dealersComboReady(header.scope)).click()
      const popover = page.locator('[data-slot="popover-content"]')
      await popover.locator('[cmdk-item]').filter({ hasNot: page.locator('svg.lucide-check') }).first().click()
      await page.keyboard.press('Escape')
      await expect(popover).toHaveCount(0)
      await header.apply()
    }
    /** La pestaña contesta: un cuadro y un reloj corren. Colgada, esto no vuelve y la prueba falla por tiempo. */
    const responds = async () => {
      const answered = page.evaluate(() => new Promise<boolean>((done) => requestAnimationFrame(() => setTimeout(() => done(true), 200))))
      answered.catch(() => undefined)
      const ok = await Promise.race([answered, new Promise<boolean>((done) => setTimeout(() => done(false), 15_000))])
      expect(ok, 'the tab stopped answering after changing the dealers').toBe(true)
    }

    // Sin dealer → uno: sale la lista de ese dealer.
    const one = await nextList(page, (b) => b.dealerIds.length === 1, tickOneMore)
    await responds()
    await shownNumbers(page, one.rows)
    await expect(page.getByText(SELECT_DEALER)).toHaveCount(0)

    // Con uno elegido se tilda otro: sale la lista de los dos (mientras llegan sus casillas la tabla queda sin filas).
    const two = await nextList(page, (b) => b.dealerIds.length === 2, tickOneMore)
    expect(two.body.dealerIds).toContain(one.body.dealerIds[0])
    await responds()
    await shownNumbers(page, two.rows)

    // Y de vuelta a ninguno: el cartel, con la pestaña viva. Con algunos elegidos, «All Dealers» primero tilda todos y
    // después destilda: se insiste hasta que no quede ninguno tildado (leer el ícono justo después del clic da el de antes).
    const header = await filtersScope(page)
    await (await dealersComboReady(header.scope)).click()
    const popover = page.locator('[data-slot="popover-content"]')
    const all = popover.locator('button').filter({ hasText: /All Dealers/i }).first()
    const ticked = popover.locator('[cmdk-item] svg.lucide-check')
    await expect(async () => {
      if ((await ticked.count()) > 0) await all.click()
      await expect(ticked).toHaveCount(0, { timeout: 1_000 })
    }).toPass({ timeout: 15_000 })
    await page.keyboard.press('Escape')
    await expect(popover).toHaveCount(0)
    await header.apply()
    await responds()
    await expect(page.getByText(SELECT_DEALER)).toBeVisible({ timeout: 30_000 })
    await noHorizontalScroll(page)
  })

  test('clic en el VIN con Status y «Filter date by Completed» puestos: el chip, y con su X la misma lista de antes', async ({ page }) => {
    await page.goto(ROUTE)
    await screenReady(page)

    // Un día con alguna WO Completed, buscado en lo que responde la propia lista (por fecha de terminación).
    const firstRequest = page.waitForRequest((r) => isList(r) && bodyOf(r).dealerIds.length > 0, { timeout: 90_000 })
    await chooseAllDealers(page, false)
    await chooseAllDealers(page, true)
    const dealerIds = bodyOf(await firstRequest).dealerIds
    const today = new Date().toISOString().slice(0, 10)
    const probe = await page.request.post(LIST, {
      data: { dealerIds, dateByCompleted: true, dateFrom: addDays(today, -180), dateTo: today, offset: 0, limit: 25 },
    })
    expect(probe.status()).toBe(200)
    const completed = ((await probe.json()) as { rows: Row[] }).rows.find((r) => r.statusId === COMPLETED && r.statusDate)
    expect(completed, 'the company of the session has no Completed work order in the last 180 days').toBeTruthy()
    const day = completed!.statusDate!.slice(0, 10)

    // La barra arranca con ese día (su memoria de 30 minutos), y en el panel: Status = Completed y «Filter date by Completed».
    await page.evaluate(([key, d]) => window.localStorage.setItem(key, JSON.stringify({ from: d, to: d, at: Date.now() })), [HEADER_KEY, day] as const)
    await page.goto(ROUTE)
    await screenReady(page)
    await openFilterPanel(page)
    const byCompleted = page.locator('#wo-filter-byCompleted')
    if ((await byCompleted.getAttribute('aria-checked')) !== 'true') await byCompleted.click()
    await expect(page.getByRole('columnheader', { name: 'Date Completed' })).toBeVisible()
    const before = await nextList(
      page,
      (b) => b.dateByCompleted === true && Array.isArray(b.statusIds) && b.dateFrom === day,
      async () => {
        await page.locator('[data-testid="wo-filter-status"]').getByRole('combobox').click()
        await page.getByRole('option', { name: 'Completed' }).click()
        await page.keyboard.press('Escape')
      },
    )
    expect(before.body).toMatchObject({ dateFrom: day, dateTo: day, dateByCompleted: true, statusIds: [COMPLETED] })
    expect(before.rows.length).toBeGreaterThan(0)
    await shownNumbers(page, before.rows)

    // Clic en el VIN de la primera fila: la lista de ese auto, sin ningún otro filtro ni el rango.
    const target = before.rows[0]
    const byCar = await nextList(
      page,
      (b) => b.idCar === target.idCar,
      () => rowOf(page, target.fullNro).locator('[data-testid="wo-vin"]').click(),
    )
    expect(Object.keys(byCar.body).sort()).toEqual(['dealerIds', 'idCar', 'limit', 'offset'])
    expect(byCar.rows.map((r) => r.id)).toContain(target.id)
    for (const row of byCar.rows) expect(row.idCar).toBe(target.idCar)
    await shownNumbers(page, byCar.rows)
    const chip = page.getByText(`VIN ${target.vin}`, { exact: true })
    await expect(chip).toBeVisible()
    await expect(page.getByText('Status: Completed')).toHaveCount(0)
    // La columna Date vuelve a ser la del alta, y la barra queda sin rango.
    await expect(page.getByRole('columnheader', { name: 'Date Completed' })).toHaveCount(0)
    const emptyHeader = await filtersScope(page)
    await expect(emptyHeader.scope.getByRole('button', { name: 'Select dates' }).first()).toBeVisible()
    await emptyHeader.apply()

    // La X del chip: la misma lista de antes, con su rango y sus filtros.
    await backToList(page, before, () => page.getByRole('button', { name: 'Back to the previous list' }).click())
    await expect(chip).toHaveCount(0)
    await expect(page.getByText('Status: Completed')).toBeVisible()
    await expect(page.getByRole('columnheader', { name: 'Date Completed' })).toBeVisible()
    const header = await filtersScope(page)
    await expect(header.scope.getByRole('button', { name: `${mdy(day)} – ${mdy(day)}` }).first()).toBeVisible()
    await header.apply()

    // «Clear all» (Reset): quita el Status y vacía el rango, pero no «Filter date by Completed».
    const reset = await nextList(page, (b) => !('statusIds' in b), () => page.getByRole('button', { name: 'Clear all' }).click())
    expect(reset.body).toMatchObject({ dateByCompleted: true })
    expect(reset.body).not.toHaveProperty('dateFrom')
    // Se deja la casilla como estaba al entrar: se recuerda entre visitas.
    await openFilterPanel(page)
    await byCompleted.click()
    await expect(byCompleted).toHaveAttribute('aria-checked', 'false')
    await noHorizontalScroll(page)
  })

  test('las ventanas de una WO: historial, daños, y el mapa, las fotos y los adjuntos si la lista trae alguna', async ({ page }) => {
    const first = await openWithAllDealers(page)
    expect(first.rows.length, 'the company of the session has no open work orders: pick another E2E_WO_COMPANY_ID').toBeGreaterThan(0)
    const target = first.rows[0]
    const dialog = page.getByRole('dialog')
    const closeWindow = async () => {
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }

    // El detalle pide `/detail` al abrir la flecha y muestra la cabecera y la tabla con las invoices.
    const row = rowOf(page, target.fullNro)
    const [detailResponse] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === `${WO_API}/${target.id}/detail`, { timeout: 60_000 }),
      row.getByRole('button', { name: 'Show details' }).click(),
    ])
    expect(detailResponse.status()).toBe(200)
    const detail = page.locator('[data-testid="wo-detail"]').first()
    await expect(detail.locator('[data-testid="wo-detail-data"]')).toContainText('Created by')
    await expect(detail.getByRole('columnheader', { name: 'Invoice #' })).toBeVisible()
    await expect(detail.getByRole('columnheader', { name: 'Check #' })).toBeVisible()

    // ---- Historial: pide `/log`, muestra la antigüedad total y la tabla (o su vacío).
    const [logResponse] = await Promise.all([
      page.waitForResponse((r) => new URL(r.url()).pathname === `${WO_API}/${target.id}/log`, { timeout: 60_000 }),
      detail.getByRole('button', { name: 'View log' }).click(),
    ])
    expect(logResponse.status()).toBe(200)
    const log = (await logResponse.json()) as { rows: unknown[]; totalAge: { label: string } | null }
    await expect(dialog.getByRole('heading', { name: `Log of WO# ${target.fullNro}` })).toBeVisible()
    await expect(dialog.locator('[data-testid="wo-log-total"]')).toHaveText(`Total age: ${log.totalAge?.label || '—'}`)
    if (log.rows.length > 0) await expect(dialog.getByRole('columnheader', { name: 'Time since previous' })).toBeVisible()
    else await expect(dialog.getByText('No changes yet')).toBeVisible()
    // Ninguna etiqueta de legacy a la vista: el cambio se muestra como texto.
    await expect(dialog.getByText(/<\/?(b|br|span)\b/i)).toHaveCount(0)
    await closeWindow()

    // ---- Daños: el croquis de 14 × 8, solo para mirar (sin Save).
    await detail.getByRole('button', { name: 'View damages' }).click()
    await expect(dialog.getByRole('heading', { name: `Damages of WO# ${target.fullNro}` })).toBeVisible()
    await expect(dialog.locator('[data-testid="wo-damages-grid"] > span')).toHaveCount(14 * 8)
    await expect(dialog.locator('[data-testid="wo-damages-count"]')).toContainText('Areas with damage:')
    await expect(dialog.getByRole('button', { name: 'Save' })).toHaveCount(0)
    await closeWindow()
    // El detalle sigue abierto después de cerrar las ventanas.
    await expect(detail).toBeVisible()

    // ---- El mapa de la WO, si alguna fila cargada tiene ubicación.
    const located = first.rows.find((r) => r.lat !== null && r.lng !== null)
    if (located) {
      await (await openRowIcons(page, located.fullNro)).getByRole('button', { name: 'View WO location' }).click()
      await expect(dialog.getByRole('heading', { name: `WO# ${located.fullNro} was created here` })).toBeVisible()
      await expect(dialog.locator('iframe')).toBeVisible()
      await closeWindow()
    } else {
      test.info().annotations.push({ type: 'not-covered', description: 'no loaded work order has a location: the map window was not opened' })
    }

    // ---- Fotos y adjuntos, si alguna fila tiene: la ventana abre y muestra la lista o su vacío (los archivos pasan por PRO).
    const withPhotos = first.rows.find((r) => r.photosCount > 0)
    if (withPhotos) {
      const icons = await openRowIcons(page, withPhotos.fullNro)
      const [photos] = await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === `/api/work-order-files/${withPhotos.id}/photos`, { timeout: 60_000 }),
        icons.getByRole('button', { name: /^Photos:/ }).click(),
      ])
      await expect(dialog.getByRole('heading', { name: `Photos of WO# ${withPhotos.fullNro}` })).toBeVisible()
      if (photos.status() === 200) {
        const files = ((await photos.json()) as { files: string[] }).files
        if (files.length > 0) await expect(dialog.locator(`img[src^="/api/work-order-files/${withPhotos.id}/photos/"]`).first()).toBeVisible()
        else await expect(dialog.getByText('No photos')).toBeVisible()
      } else {
        await expect(dialog.locator('[data-testid="wo-window-error"]')).toBeVisible()
      }
      await closeWindow()
    }
    const withAttachments = first.rows.find((r) => r.attachmentsCount > 0)
    if (withAttachments) {
      const icons = await openRowIcons(page, withAttachments.fullNro)
      const [attachments] = await Promise.all([
        page.waitForResponse((r) => new URL(r.url()).pathname === `/api/work-order-files/${withAttachments.id}/attachments`, { timeout: 60_000 }),
        icons.getByRole('button', { name: 'View attachments' }).click(),
      ])
      await expect(dialog.getByRole('heading', { name: `Attachments of WO# ${withAttachments.fullNro}` })).toBeVisible()
      if (attachments.status() === 200) {
        const files = ((await attachments.json()) as { files: string[] }).files
        if (files.length > 0) await expect(dialog.locator('[data-testid="wo-attachments"] > li')).toHaveCount(files.length)
        else await expect(dialog.getByText('No attachments')).toBeVisible()
      } else {
        await expect(dialog.locator('[data-testid="wo-window-error"]')).toBeVisible()
      }
      await closeWindow()
    }
    await noHorizontalScroll(page)
  })

  test('los íconos de la fila: agrupados se despliegan, la ruedita los deja a la vista y se recuerda', async ({ page }) => {
    const first = await openWithAllDealers(page)
    const target = first.rows.find((r) => r.lat !== null && r.lng !== null)
    if (!target) throw new Error('no loaded work order has a location: pick another E2E_WO_COMPANY_ID')
    const row = rowOf(page, target.fullNro)
    const inRow = row.getByRole('button', { name: 'View WO location' })
    const actionsHeader = page.getByRole('columnheader', { name: 'Actions' }).first()
    const width = async () => (await actionsHeader.boundingBox())?.width ?? 0

    // De fábrica: un ícono de ver íconos y el «⋯»; la columna, angosta y con todo adentro.
    await expect(inRow).toHaveCount(0)
    const grouped = await width()
    expect(grouped).toBeLessThanOrEqual(110)
    const icons = await openRowIcons(page, target.fullNro)
    const pin = icons.getByRole('button', { name: 'View WO location' })
    await expect(pin).toBeVisible()
    const cell = await row.locator('td').last().boundingBox()
    for (const name of [/^View icons/, /^Actions$/]) {
      const box = await row.getByRole('button', { name }).boundingBox()
      expect(box!.x, `${name} is cut by its column`).toBeGreaterThanOrEqual(cell!.x)
      expect(box!.x + box!.width, `${name} is cut by its column`).toBeLessThanOrEqual(cell!.x + cell!.width + 0.5)
    }

    if (isMobile(page)) {
      await row.getByRole('button', { name: /^View icons/ }).click()
      await expect(icons).toHaveCount(0)
    } else {
      // Un clic sobre el ícono ya desplegado no lo cierra; pasar del ícono a lo desplegado, tampoco; salir, sí.
      await row.getByRole('button', { name: /^View icons/ }).click()
      await expect(icons).toBeVisible()
      await pin.hover()
      await page.waitForTimeout(400)
      await expect(icons).toBeVisible()
      await page.mouse.move(5, 5)
      await expect(icons).toHaveCount(0)
      // Con el teclado: Enter abre y el foco entra; Escape cierra y vuelve al botón.
      await row.getByRole('button', { name: /^View icons/ }).focus()
      await page.keyboard.press('Enter')
      await expect(icons).toBeVisible()
      await page.keyboard.press('Escape')
      await expect(icons).toHaveCount(0)
      await expect(row.getByRole('button', { name: /^View icons/ })).toBeFocused()
    }

    // La ruedita, a la derecha de «Columns».
    const gear = page.getByRole('button', { name: 'Table settings' })
    const choose = async (name: 'Full' | 'Grouped') => {
      await gear.click()
      await page.getByRole('radiogroup', { name: 'Row icons' }).or(page.getByRole('group', { name: 'Row icons' })).getByRole('radio', { name }).click()
      await page.keyboard.press('Escape')
    }
    const columnsBox = await page.getByRole('button', { name: 'Toggle columns' }).boundingBox()
    const gearBox = await gear.boundingBox()
    expect(gearBox!.x).toBeGreaterThan(columnsBox!.x)
    await choose('Full')
    await expect(inRow).toBeVisible()
    await expect(row.getByRole('button', { name: /^View icons/ })).toHaveCount(0)
    expect(await width()).toBeGreaterThan(grouped + 80)

    // Se recuerda al volver a entrar.
    await page.reload()
    await screenReady(page)
    await expect(inRow).toBeVisible({ timeout: 60_000 })
    await choose('Grouped')
    await expect(inRow).toHaveCount(0)
    await noHorizontalScroll(page)
  })

  test('Photos, Attachments y «WO with survey»: cada uno viaja, filtra y tiene su chip', async ({ page }) => {
    const first = await openWithAllDealers(page)
    await openFilterPanel(page)
    const pick = (id: string, name: string) => page.getByTestId(id).getByRole('radio', { name, exact: true }).click()

    const withPhotos = await nextList(page, (b) => b.photo === true, () => pick('wo-filter-photo', 'With'))
    for (const r of withPhotos.rows) expect(r.photosCount, r.fullNro).toBeGreaterThan(0)
    await expect(page.getByText('With photos', { exact: true })).toBeVisible()
    const withoutPhotos = await nextList(page, (b) => b.photo === false, () => pick('wo-filter-photo', 'Without'))
    for (const r of withoutPhotos.rows) expect(r.photosCount, r.fullNro).toBe(0)
    expect(withPhotos.rows.length + withoutPhotos.rows.length, 'both sides are empty').toBeGreaterThan(0)
    // Volver a «All» es la lista de antes (puede salir de la memoria, sin otro pedido).
    await pick('wo-filter-photo', 'All')
    await shownNumbers(page, first.rows)

    const withFiles = await nextList(page, (b) => b.attachments === true, () => pick('wo-filter-attachments', 'With'))
    for (const r of withFiles.rows) expect(r.attachmentsCount, r.fullNro).toBeGreaterThan(0)
    const withoutFiles = await nextList(page, (b) => b.attachments === false, () => pick('wo-filter-attachments', 'Without'))
    for (const r of withoutFiles.rows) expect(r.attachmentsCount, r.fullNro).toBe(0)
    await pick('wo-filter-attachments', 'All')
    await shownNumbers(page, first.rows)

    const survey = page.getByRole('switch', { name: 'WO with survey', exact: true })
    const surveyed = await nextList(page, (b) => b.survey === true, () => survey.click())
    for (const r of surveyed.rows) expect(r.hasSurvey, r.fullNro).toBe(true)
    test.info().annotations.push({ type: 'rows', description: `photos ${withPhotos.rows.length}/${withoutPhotos.rows.length}, attachments ${withFiles.rows.length}/${withoutFiles.rows.length}, survey ${surveyed.rows.length}` })
    await noHorizontalScroll(page)
  })

  test('el aviso «services added», si aparece: activa y desactiva el filtro', async ({ page }) => {
    await page.goto(ROUTE)
    await screenReady(page)
    const noticesResponse = page.waitForResponse((r) => new URL(r.url()).pathname === NOTICES && r.status() === 200, { timeout: 90_000 })
    await chooseAllDealers(page, false)
    await chooseAllDealers(page, true)
    const notices = (await (await noticesResponse).json()) as { servicesAdded: number | null }
    const added = page.locator('[data-testid="wo-services-added"]')
    if (!notices.servicesAdded) {
      await expect(added).toHaveCount(0)
      test.info().annotations.push({ type: 'not-covered', description: 'the company has no work orders with services added: the notice is not shown' })
      return
    }
    await expect(added).toHaveText(`Services added (${notices.servicesAdded})`)
    await expect(added).toHaveAttribute('aria-pressed', 'false')

    // Clic: solo las WO con servicios agregados; el aviso queda marcado y en negrita.
    const only = await nextList(page, (b) => b.onlyServicesAdded === true, () => added.click())
    expect(only.rows.length).toBeGreaterThan(0)
    await shownNumbers(page, only.rows)
    await expect(added).toHaveAttribute('aria-pressed', 'true')
    await expect(added).toHaveClass(/font-bold/)

    // Otro clic: vuelve la lista de antes.
    const back = await nextList(page, (b) => !('onlyServicesAdded' in b), () => added.click())
    expect(Object.keys(back.body).sort()).toEqual(['dealerIds', 'limit', 'offset'])
    await expect(added).toHaveAttribute('aria-pressed', 'false')
  })

  test('el refresco: con el reloj adelantado sale un pedido de lista y el detalle sigue abierto; destildado, no sale', async ({ page }) => {
    // El reloj del navegador, bajo control: el tiempo corre solo y además se puede adelantar.
    await page.clock.install()
    const config = page.waitForResponse((r) => new URL(r.url()).pathname === CONFIG && r.status() === 200, { timeout: 90_000 })
    const first = await openWithAllDealers(page)
    expect(first.rows.length).toBeGreaterThan(0)
    const refreshSeconds = ((await (await config).json()) as { refreshSeconds: number }).refreshSeconds
    expect(refreshSeconds).toBeGreaterThanOrEqual(30)

    // La casilla viene marcada de fábrica.
    const auto = page.locator('#wo-auto-refresh')
    await expect(auto).toHaveAttribute('aria-checked', 'true')

    // Un detalle abierto y una WO tildada, para ver que el refresco no los toca.
    const target = first.rows[0]
    const row = rowOf(page, target.fullNro)
    await row.getByRole('button', { name: 'Show details' }).click()
    const detail = page.locator('[data-testid="wo-detail"]').first()
    await expect(detail.locator('[data-testid="wo-detail-data"]')).toBeVisible({ timeout: 60_000 })
    await row.getByRole('checkbox').first().click()
    await expect(page.locator('[data-testid="wo-selected-count"]')).toBeVisible()
    const scroller = page.locator('main table').first().locator('xpath=ancestor::div[contains(@class,"overflow")][1]')
    const scrollBefore = await scroller.evaluate((el) => el.scrollTop)

    // Se cumple el tiempo: sale un pedido de la lista (y del resumen), con el mismo filtro.
    const [refreshed] = await Promise.all([
      page.waitForRequest((r) => isList(r) && (bodyOf(r).offset ?? 0) === 0, { timeout: 60_000 }),
      page.waitForRequest((r) => new URL(r.url()).pathname === SUMMARY, { timeout: 60_000 }),
      page.clock.fastForward((refreshSeconds + 1) * 1000),
    ])
    expect(bodyOf(refreshed)).toEqual(first.body)
    await expect(detail).toBeVisible()
    await expect(row.getByRole('button', { name: 'Hide details' })).toBeVisible()
    await expect(page.locator('[data-testid="wo-selected-count"]')).toBeVisible()
    expect(await scroller.evaluate((el) => el.scrollTop)).toBe(scrollBefore)

    // Destildado: se adelanta el reloj dos veces el tiempo y no sale ningún pedido de lista.
    await page.waitForLoadState('networkidle')
    await auto.click()
    await expect(auto).toHaveAttribute('aria-checked', 'false')
    let asked = 0
    const count = (r: Request) => {
      if (isList(r)) asked += 1
    }
    page.on('request', count)
    await page.clock.fastForward(refreshSeconds * 2 * 1000 + 1000)
    await page.waitForTimeout(1_500)
    page.off('request', count)
    expect(asked, 'with the switch off the list refreshed by itself').toBe(0)
    await expect(detail).toBeVisible()
  })
})

/** Entra a la pantalla y elige todos los dealers: devuelve la primera tanda de la vista por defecto. */
async function openWithAllDealers(page: Page) {
  await page.goto(ROUTE)
  await page.evaluate((key) => window.localStorage.removeItem(key), HEADER_KEY)
  await page.goto(ROUTE)
  await screenReady(page)
  await chooseAllDealers(page, false)
  await expect(page.getByText(SELECT_DEALER)).toBeVisible({ timeout: 30_000 })
  const first = await nextList(page, (b) => b.dealerIds.length > 0, () => chooseAllDealers(page, true))
  await shownNumbers(page, first.rows)
  return first
}
