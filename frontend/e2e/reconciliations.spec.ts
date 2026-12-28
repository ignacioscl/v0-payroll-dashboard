/**
 * Billing › Reconciliations (plans/plan-reconciliations-v0, T11.5): el camino entero de un cheque en PRO, en compu y en
 * celular, contra la copia local (Admin Company de Auto Wax, dealer AutoNation Chevrolet Pembroke Pines).
 *
 * Recorre (mock v2): la barra del cheque → doble clic en Start (se crea un solo cheque) → tilde de una invoice entera → tilde de
 * dos líneas de otra → cerrar el navegador y volver por el aviso de Pending: está todo lo tildado → quitar una fila con confirmación → Check #
 * repetido: el error del servidor va al campo con el foco → Complete con saldo (confirmación) → Delete desde la solapa «Checks».
 * En cada paso mira la base: lo que la pantalla dice que grabó está grabado.
 *
 * Compu y celular corren a la vez, así que cada uno usa sus invoices. Deja la copia como estaba: borra el cheque, sus
 * filas, su log y las anotaciones de sus invoices, y recalcula el estado de pago de esas invoices.
 */
import { chromium, expect, test, type Page } from '@playwright/test'
import { dealersCombo, E2E_MISSING_USER, E2E_MISSING_USER_REASON, filtersScope, login, noHorizontalScroll, pickDealerAndRange } from './helpers'
import { exec, ids, mdy, mustHave, query, requireLocalDb, scalar, sqlText, unpaidInvoices } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const DEALER = 'AutoNation Chevrolet Pembroke Pines' // 664, empresa 79
const EXISTING_CHECK = '3400334504' // otro cheque activo del mismo dealer
const ID_DEALER = 664

const rows = (idBilling: number) =>
  Number(scalar(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing=${idBilling};`))

async function openScreen(page: Page, from = '2026-10-01', to = '2026-11-30') {
  await page.goto('/billing/reconciliations')
  // El rango filtra las invoices por su período (v7) y los cheques por Check Date: entran las del e2e y la fecha del cheque.
  await pickDealerAndRange(page, DEALER, mdy(from), mdy(to))
}

test('Reconciliations: un cheque de punta a punta, y cerrar el navegador a mitad no pierde lo tildado', async ({ browser }, testInfo) => {
  test.setTimeout(300_000)
  // Dos invoices de WO sin cobrar, distintas en compu y en celular.
  const first = testInfo.project.name === 'mobile' ? 2 : 0
  const unpaid = unpaidInvoices(ID_DEALER, 2, { minLines: 2 })
  const what = `four unpaid work order invoices of dealer ${ID_DEALER}`
  const inv = { whole: mustHave(unpaid, first, what), lines: mustHave(unpaid, first + 1, what) }
  const from = inv.whole.from < inv.lines.from ? inv.whole.from : inv.lines.from
  const to = inv.whole.to > inv.lines.to ? inv.whole.to : inv.lines.to
  const touched = [inv.whole.id, inv.lines.id]
  for (const id of touched) {
    expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${id});`), `invoice ${id} sin cobro antes de empezar`).toBe('0')
  }
  // Compu y celular arrancan en el mismo milisegundo: cada uno con su prefijo, si no arman el mismo Check #.
  const checkNumber = `${testInfo.project.name === 'mobile' ? '76' : '77'}${Date.now() % 100_000_000}`
  const beforeLog = Number(scalar('SELECT IFNULL(MAX(id),0) FROM LOG_CHANGE;'))
  const beforePending = Number(scalar('SELECT IFNULL(MAX(id),0) FROM PAY_STATUS_PENDING;'))
  const created = () =>
    query(`SELECT id FROM BILLING WHERE check_number=${sqlText(checkNumber)} AND id_dealer_provider=79;`, ['id']).map((r) => Number(r.id))

  let context = await browser.newContext(testInfo.project.use)
  let page = await context.newPage()
  try {
    await login(page)
    await openScreen(page, from, to)

    // Al entrar: las invoices del dealer, sin cheque (casillas apagadas hasta «Start»), y el aviso de qué hacer.
    await expect(page.getByText('Fill in the check and press Start to select invoices.')).toBeVisible({ timeout: 30_000 })

    // Alta en la barra: doble clic en Start graba un solo cheque.
    await page.locator('#recon-check-number').fill(checkNumber)
    await page.locator('#recon-check-date').fill(from)
    await page.locator('#recon-check-amount').fill('350')
    await page.getByRole('button', { name: 'Start', exact: true }).dblclick()
    await expect(page.getByText(`Check ${checkNumber} started`)).toBeVisible({ timeout: 30_000 })
    expect(created()).toHaveLength(1)
    const idBilling = created()[0]
    await expect(page.getByText('Pending', { exact: true }).first()).toBeVisible()

    // Una invoice entera: queda en la lista, tildada (mock v2 §2).
    const search = page.getByRole('searchbox', { name: 'Search by Invoice #, VIN / Stock #, PO / RO' })
    await search.fill(inv.whole.nro)
    const whole = page.getByRole('checkbox', { name: `Select invoice ${inv.whole.nro}` })
    await whole.click()
    await expect(whole).toBeChecked({ timeout: 30_000 })
    await expect.poll(() => rows(idBilling)).toBe(1)

    // Dos líneas de otra.
    await search.fill(inv.lines.nro)
    const invoiceRow = page.locator('main tbody tr').filter({ hasText: inv.lines.nro }).first()
    await invoiceRow.getByRole('button', { name: 'Show lines' }).click()
    const lineBoxes = page.getByRole('checkbox', { name: /^Select WO / })
    await expect(lineBoxes.first()).toBeVisible({ timeout: 30_000 })
    for (const i of [0, 1]) {
      await lineBoxes.nth(i).click()
      await expect(lineBoxes.nth(i)).toBeChecked({ timeout: 30_000 })
    }
    await expect.poll(() => rows(idBilling)).toBe(3)

    // Cerrar el navegador a mitad y volver: el aviso de Pending lo trae, con todo lo tildado.
    await context.close()
    context = await browser.newContext(testInfo.project.use)
    page = await context.newPage()
    await login(page)
    await openScreen(page, from, to)
    await page.getByRole('status').getByRole('button', { name: checkNumber }).click()
    await expect(page.getByRole('tab', { name: 'In this check (3)' })).toBeVisible({ timeout: 30_000 })

    // Quitar una fila, con confirmación.
    await page.getByRole('checkbox', { name: 'Select row' }).first().click()
    await page.getByRole('button', { name: 'Remove selected (1)' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Remove', exact: true }).click()
    await expect.poll(() => rows(idBilling)).toBe(2)
    await expect(page.getByRole('tab', { name: 'In this check (2)' })).toBeVisible({ timeout: 30_000 })

    // Check # repetido: el error del servidor va al campo, con el foco.
    await page.locator('#recon-check-number').fill(EXISTING_CHECK)
    await page.getByRole('button', { name: 'Save check' }).click()
    await expect(page.getByText(`Check # ${EXISTING_CHECK} already exists for this dealer.`)).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#recon-check-number')).toBeFocused()
    await expect(page.locator('#recon-check-number')).toBeInViewport()
    expect(scalar(`SELECT check_number FROM BILLING WHERE id=${idBilling};`)).toBe(checkNumber)
    await page.locator('#recon-check-number').fill(checkNumber)

    // Complete con saldo: pide confirmación; la barra queda lista para otro cheque.
    await page.getByRole('button', { name: /^Complete( reconciliation)?$/ }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Complete anyway' }).click()
    await expect(page.getByText(`Check ${checkNumber} reconciled`)).toBeVisible({ timeout: 30_000 })
    expect(scalar(`SELECT workflow FROM BILLING WHERE id=${idBilling};`)).toBe('1')
    await expect(page.getByRole('heading', { name: 'New check' })).toBeVisible()

    // Delete desde «Checks» (ya Reconciled: se busca con Status = All).
    await page.getByRole('tab', { name: /^Checks/ }).click()
    await page.getByRole('button', { name: /^Clear Status: / }).click()
    const row = page.locator('main tbody tr').filter({ hasText: checkNumber }).first()
    await row.getByRole('button', { name: 'Actions' }).click()
    await page.getByRole('menuitem', { name: 'Delete' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Delete check' }).click()
    await expect(page.getByText(`Check ${checkNumber} deleted`)).toBeVisible({ timeout: 30_000 })
    expect(scalar(`SELECT estado FROM BILLING WHERE id=${idBilling};`)).toBe('0')
    expect(rows(idBilling)).toBe(0)
  } finally {
    await context.close().catch(() => {})
    const checks = created()
    if (checks.length) {
      exec(
        `DELETE FROM BILLING_WO_REL WHERE id_billing IN (${ids(checks)});
         DELETE FROM LOG_CHANGE WHERE id>${beforeLog} AND id_billing IN (${ids(checks)});
         DELETE FROM BILLING WHERE id IN (${ids(checks)});`,
      )
    }
    exec(
      `DELETE FROM PAY_STATUS_PENDING WHERE id>${beforePending}
          AND (id_statement IN (${ids(touched)}) OR id_billing IN (${ids(checks.length ? checks : [0])})
            OR id_statement_inv_rel IN (SELECT r.id FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement IN (${ids(touched)})));
       REPLACE INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status, fecha)
         SELECT id, GET_STATEMENT_PAYMENT_STATUS(id), NOW() FROM INVOICE_STATEMENT WHERE id IN (${ids(touched)});`,
    )
  }
  for (const id of touched) expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${id});`)).toBe('0')
})

/**
 * «Hide $0 invoices» en Open invoices (plans/plan-reconciliations-ocultar-invoices-en-cero, T3.2), con AutoNation BMW of
 * Delray Beach (903), el del mail de Tammy: 2.458 de sus 2.587 invoices abiertas valen $0.00. Cada proyecto, su invoice de $0 con dos líneas.
 *
 * Recorre: prendido al entrar, la de $0 no sale; apagado sale; buscando sale y el switch queda trabado. Con el cheque:
 * buscando se carga una línea; sin búsqueda la invoice sigue en la lista porque ya está en el cheque, pero «Select all
 * shown» no manda la otra línea y en su detalle la otra no se puede tildar ni está «Select all lines» (review 1 G3,
 * review 2 G1); la cargada se saca. Deja la copia como estaba.
 */
test('Reconciliations: «Hide $0 invoices» oculta las de $0, salvo apagado, buscando o ya en el cheque', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const BMW = 'AutoNation BMW of Delray Beach' // 903, empresa 79
  const inv = testInfo.project.name === 'mobile'
    ? { id: 593644, nro: 'BMW50839', day: '09/11/2026' }
    : { id: 544971, nro: 'BMW34', day: '05/04/2026' }
  expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${inv.id});`), `invoice ${inv.id} sin cobro antes de empezar`).toBe('0')
  expect(scalar(`SELECT GET_TOTAL_BY_STATEMENT(id, discount, NULL, discount_type, NULL) FROM INVOICE_STATEMENT WHERE id=${inv.id};`)).toMatch(/^0(\.0+)?$/)
  const lineIds = query(`SELECT id FROM INVOICE_STATEMENT_INV_REL WHERE id_statement=${inv.id} ORDER BY id;`, ['id']).map((r) => Number(r.id))
  expect(lineIds).toHaveLength(2)
  const checkNumber = `${testInfo.project.name === 'mobile' ? '72' : '73'}${Date.now() % 100_000_000}`
  const beforeLog = Number(scalar('SELECT IFNULL(MAX(id),0) FROM LOG_CHANGE;'))
  const beforePending = Number(scalar('SELECT IFNULL(MAX(id),0) FROM PAY_STATUS_PENDING;'))
  const created = () =>
    query(`SELECT id FROM BILLING WHERE check_number=${sqlText(checkNumber)} AND id_dealer_provider=79;`, ['id']).map((r) => Number(r.id))
  const inCheck = (idBilling: number) =>
    query(`SELECT id_statement_inv_rel AS l FROM BILLING_WO_REL WHERE id_billing=${idBilling} AND id_statement_inv_rel IN (${ids(lineIds)});`, ['l']).map((r) => Number(r.l))
  const touched = new Set<number>([inv.id])
  // La fila de la invoice, por su casilla (la WO de una individual puede tener el mismo número que la invoice).
  const zeroRow = () =>
    page.locator('main tbody tr').filter({ has: page.getByRole('checkbox', { name: `Select invoice ${inv.nro}`, exact: true }) })
  const hideZero = page.locator('#recon-hide-zero')
  try {
    await login(page)
    await page.goto('/billing/reconciliations')
    await pickDealerAndRange(page, BMW, inv.day, inv.day)
    await expect(page.getByText('Fill in the check and press Start to select invoices.')).toBeVisible({ timeout: 30_000 })

    // Prendido al entrar: la de $0 no sale. Apagado, sale; prendido otra vez, se va.
    await expect(hideZero).toBeChecked()
    await expect(hideZero).toBeEnabled()
    await hideZero.click()
    await expect(zeroRow()).toBeVisible({ timeout: 30_000 })
    await hideZero.click()
    await expect(zeroRow()).toHaveCount(0, { timeout: 30_000 })

    // Cada cambio de dealer lo vuelve a prender, también al volver al dealer donde se apagó (code review G1).
    await hideZero.click()
    await expect(zeroRow()).toBeVisible({ timeout: 30_000 })
    await pickDealerAndRange(page, DEALER, inv.day, inv.day)
    await expect(hideZero).toBeChecked({ timeout: 30_000 })
    await pickDealerAndRange(page, BMW, inv.day, inv.day)
    await expect(hideZero).toBeChecked({ timeout: 30_000 })
    await expect(zeroRow()).toHaveCount(0, { timeout: 30_000 })

    // Buscando su número sale, y el switch queda trabado y apagado.
    const search = page.getByRole('searchbox', { name: 'Search by Invoice #, VIN / Stock #, PO / RO' })
    await search.fill(inv.nro)
    await expect(zeroRow()).toBeVisible({ timeout: 30_000 })
    await expect(hideZero).toBeDisabled()
    await expect(hideZero).not.toBeChecked()

    // Start del cheque y, buscando, una línea de la invoice de $0.
    await page.locator('#recon-check-number').fill(checkNumber)
    await page.locator('#recon-check-date').fill('2026-11-20')
    await page.locator('#recon-check-amount').fill('10')
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.getByText(`Check ${checkNumber} started`)).toBeVisible({ timeout: 30_000 })
    expect(created()).toHaveLength(1)
    const idBilling = created()[0]
    await zeroRow().getByRole('button', { name: 'Show lines' }).click()
    const lineBoxes = page.getByRole('checkbox', { name: /^Select WO / })
    await expect(lineBoxes).toHaveCount(2, { timeout: 30_000 })
    await lineBoxes.first().click()
    await expect.poll(() => inCheck(idBilling)).toHaveLength(1)
    const loaded = inCheck(idBilling)[0]
    const other = lineIds.find((l) => l !== loaded) as number

    // Sin búsqueda: el switch vuelve a prendido y la invoice sigue en la lista, porque ya está en el cheque.
    await search.fill('')
    await expect(hideZero).toBeEnabled({ timeout: 30_000 })
    await expect(hideZero).toBeChecked()
    await expect(zeroRow()).toBeVisible({ timeout: 30_000 })

    // «Select all shown» no manda la otra línea (las demás invoices del día, con importe, sí pueden entrar).
    const selectAll = page.getByRole('button', { name: /^Select all shown \(\d+\)$/ })
    if (await selectAll.isEnabled()) {
      await selectAll.click()
      await expect.poll(() => Number(scalar(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing=${idBilling};`)), { timeout: 30_000 }).toBeGreaterThan(1)
    }
    expect(inCheck(idBilling)).toEqual([loaded])

    // En su detalle: la otra línea no se puede tildar y no está «Select all lines»; la cargada se saca.
    if (!(await lineBoxes.first().isVisible())) await zeroRow().getByRole('button', { name: 'Show lines' }).click()
    await expect(lineBoxes).toHaveCount(2, { timeout: 30_000 })
    const openBox = lineBoxes.and(page.locator('[data-state="unchecked"]'))
    const loadedBox = lineBoxes.and(page.locator('[data-state="checked"]'))
    await expect(openBox).toBeDisabled()
    await expect(page.getByRole('button', { name: 'Select all lines' })).toHaveCount(0)
    // Destildar sale del cheque al momento, sin cartel (plans/plan-wo-not-invoiced-y-bug-buscador-recurring, C1).
    await loadedBox.click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect.poll(() => inCheck(idBilling), { timeout: 30_000 }).toEqual([])
    expect(inCheck(idBilling)).not.toContain(other)
  } finally {
    const checks = created()
    if (checks.length) {
      query(
        `SELECT DISTINCT COALESCE(bw.id_statement, r.id_statement) AS s FROM BILLING_WO_REL bw
           LEFT JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bw.id_statement_inv_rel WHERE bw.id_billing IN (${ids(checks)});`,
        ['s'],
      ).forEach((r) => touched.add(Number(r.s)))
      exec(
        `DELETE FROM BILLING_WO_REL WHERE id_billing IN (${ids(checks)});
         DELETE FROM LOG_CHANGE WHERE id>${beforeLog} AND id_billing IN (${ids(checks)});
         DELETE FROM BILLING WHERE id IN (${ids(checks)});`,
      )
    }
    const all = [...touched]
    exec(
      `DELETE FROM PAY_STATUS_PENDING WHERE id>${beforePending}
          AND (id_statement IN (${ids(all)}) OR id_billing IN (${ids(checks.length ? checks : [0])})
            OR id_statement_inv_rel IN (SELECT r.id FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement IN (${ids(all)})));
       REPLACE INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status, fecha)
         SELECT id, GET_STATEMENT_PAYMENT_STATUS(id), NOW() FROM INVOICE_STATEMENT WHERE id IN (${ids(all)});`,
    )
  }
  expect(created()).toEqual([])
  expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${inv.id});`)).toBe('0')
})

/**
 * Destildar en «Open invoices» sin cartel (plans/plan-wo-not-invoiced-y-bug-buscador-recurring, C1; pedido de Alex, Auto
 * Wax). Con una invoice entera en el cheque y el filtro de WO dejando ver una sola de sus líneas, destildar esa línea pasa
 * la invoice a líneas **con todas las demás**, no solo las visibles (review 1 de GPT, G1), y mientras se leen las líneas
 * Complete queda apagado (review 2, G1). Invoices de $7 por línea, sin descuento ni impuesto: el Applied baja justo $7.
 * Deja la copia como estaba.
 */
test('Reconciliations: destildar sin cartel; con el filtro puesto, la invoice entera pasa a líneas con todas las demás', async ({ page }, testInfo) => {
  test.setTimeout(300_000)
  const inv =
    testInfo.project.name === 'mobile'
      ? { id: 622896, nro: 'CPP51391', wo: 'CPP51345', lines: 20 }
      : { id: 623186, nro: 'CPP51431', wo: 'CPP51392', lines: 19 }
  expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${inv.id});`), `invoice ${inv.id} sin cobro antes de empezar`).toBe('0')
  const checkNumber = `${testInfo.project.name === 'mobile' ? '74' : '75'}${Date.now() % 100_000_000}`
  const beforeLog = Number(scalar('SELECT IFNULL(MAX(id),0) FROM LOG_CHANGE;'))
  const beforePending = Number(scalar('SELECT IFNULL(MAX(id),0) FROM PAY_STATUS_PENDING;'))
  const created = () =>
    query(`SELECT id FROM BILLING WHERE check_number=${sqlText(checkNumber)} AND id_dealer_provider=79;`, ['id']).map((r) => Number(r.id))
  const wholeRels = (idBilling: number) =>
    Number(scalar(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing=${idBilling} AND id_statement=${inv.id};`))
  const lineRels = (idBilling: number) =>
    Number(
      scalar(
        `SELECT COUNT(*) FROM BILLING_WO_REL bw JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bw.id_statement_inv_rel
          WHERE bw.id_billing=${idBilling} AND r.id_statement=${inv.id};`,
      ),
    )
  try {
    await login(page)
    await page.goto('/billing/reconciliations')
    await pickDealerAndRange(page, DEALER, '11/01/2026', '11/30/2026')
    await page.locator('#recon-check-number').fill(checkNumber)
    await page.locator('#recon-check-date').fill('2026-11-29')
    await page.locator('#recon-check-amount').fill('200')
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page.getByText(`Check ${checkNumber} started`)).toBeVisible({ timeout: 30_000 })
    const idBilling = created()[0]

    // C2: «Reconciliation Date» en la barra = BILLING.fecha_alta (el día de Start), de solo lectura; y en «Checks».
    const startedOn = scalar(`SELECT DATE_FORMAT(fecha_alta, '%m/%d/%Y') FROM BILLING WHERE id=${idBilling};`) ?? ''
    const reconDate = page.locator('#recon-check-reconciliation-date')
    await expect(reconDate).toHaveValue(startedOn)
    await expect(reconDate).toHaveAttribute('readonly', '')
    await page.getByRole('tab', { name: /^Checks/ }).click()
    const checkRow = page.locator('main tbody tr').filter({ hasText: checkNumber }).first()
    await expect(checkRow).toContainText(startedOn, { timeout: 30_000 })
    await noHorizontalScroll(page)
    await page.getByRole('tab', { name: /^Open invoices/ }).click()

    // La invoice entera en el cheque; destildarla la saca al momento, sin cartel; y se vuelve a tildar.
    const search = page.getByRole('searchbox', { name: 'Search by Invoice #, VIN / Stock #, PO / RO' })
    await search.fill(inv.nro)
    const whole = page.getByRole('checkbox', { name: `Select invoice ${inv.nro}` })
    await whole.click()
    await expect.poll(() => wholeRels(idBilling), { timeout: 30_000 }).toBe(1)
    await expect(whole).toBeChecked({ timeout: 30_000 })
    await whole.click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    await expect.poll(() => wholeRels(idBilling), { timeout: 30_000 }).toBe(0)
    await expect(whole).not.toBeChecked({ timeout: 30_000 })
    await whole.click()
    await expect.poll(() => wholeRels(idBilling), { timeout: 30_000 }).toBe(1)
    await expect(whole).toBeChecked({ timeout: 30_000 })

    // Sin buscador y con el filtro de una WO: se ve una sola línea de la invoice.
    await search.fill('')
    await page.getByPlaceholder(/LFT9750/).fill(inv.wo)
    await page.getByPlaceholder(/LFT9750/).press('Enter')
    const invoiceRow = page.locator('main tbody tr').filter({ hasText: inv.nro }).first()
    await invoiceRow.getByRole('button', { name: 'Show lines' }).click()
    const lineBoxes = page.getByRole('checkbox', { name: /^Select WO / })
    await expect(lineBoxes).toHaveCount(1, { timeout: 30_000 })
    await expect(lineBoxes.first()).toBeChecked()

    // La lectura de todas las líneas (sin filtro) tarda: mientras tanto, Complete apagado.
    let release: () => void = () => {}
    const gate = new Promise<void>((r) => (release = r))
    await page.route(`**/open-invoices/${inv.id}/lines?**`, async (route) => {
      const url = new URL(route.request().url())
      if (!url.searchParams.get('wos') && !url.searchParams.get('q')) await gate
      await route.continue()
    })
    await lineBoxes.first().click()
    await expect(page.getByRole('alertdialog')).toHaveCount(0)
    const completeBtn = page.getByRole('button', { name: /^Complete( reconciliation)?$/ })
    await expect(completeBtn).toBeDisabled()
    expect(wholeRels(idBilling)).toBe(1)
    release()
    await expect.poll(() => wholeRels(idBilling), { timeout: 30_000 }).toBe(0)
    await expect.poll(() => lineRels(idBilling), { timeout: 30_000 }).toBe(inv.lines - 1)
    // Lo que queda aplicado de la invoice: sus otras líneas, $7 cada una (la entera valía $7 × todas, sin descuento).
    const linesAmount = Number(
      scalar(
        `SELECT IFNULL(SUM(isr.price * IFNULL(isr.qty, 1)), 0) FROM BILLING_WO_REL bw
           JOIN INVOICE_STATEMENT_INV_REL r ON r.id = bw.id_statement_inv_rel
           JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = r.id_invoice AND isr.id_service_invoice = r.id_invoice_service
          WHERE bw.id_billing=${idBilling} AND r.id_statement=${inv.id};`,
      ),
    )
    expect(Math.round(linesAmount * 100)).toBe((inv.lines - 1) * 700)
    await expect(completeBtn).toBeEnabled({ timeout: 30_000 })
    await page.unroute(`**/open-invoices/${inv.id}/lines?**`)
  } finally {
    const checks = created()
    if (checks.length) {
      exec(
        `DELETE FROM BILLING_WO_REL WHERE id_billing IN (${ids(checks)});
         DELETE FROM LOG_CHANGE WHERE id>${beforeLog} AND id_billing IN (${ids(checks)});
         DELETE FROM BILLING WHERE id IN (${ids(checks)});`,
      )
    }
    exec(
      `DELETE FROM PAY_STATUS_PENDING WHERE id>${beforePending}
          AND (id_statement = ${inv.id} OR id_billing IN (${ids(checks.length ? checks : [0])})
            OR id_statement_inv_rel IN (SELECT r.id FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement = ${inv.id}));
       REPLACE INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status, fecha)
         SELECT id, GET_STATEMENT_PAYMENT_STATUS(id), NOW() FROM INVOICE_STATEMENT WHERE id = ${inv.id};`,
    )
  }
  expect(created()).toEqual([])
  expect(scalar(`SELECT GET_STATEMENT_PAYMENT_STATUS(${inv.id});`)).toBe('0')
})

/**
 * El cheque de la barra es siempre del dealer de arriba (review del manual, R4): por el enlace de Invoices con otro dealer
 * arriba, arriba pasa a ser el dealer del cheque; si después se cambia el dealer, el cheque se suelta (queda Pending) y la
 * barra vuelve a «New check», sin seguir sumándole invoices de otro dealer.
 */
test('Reconciliations: el cheque cargado es siempre del dealer de arriba', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'La regla no depende del tamaño de pantalla')
  test.setTimeout(180_000)
  const OTHER = 'AutoNation Chevrolet Coral Gables'
  const checkNumber = `78${Date.now() % 100_000_000}`
  const beforeLog = Number(scalar('SELECT IFNULL(MAX(id),0) FROM LOG_CHANGE;'))
  const created = () =>
    query(`SELECT id FROM BILLING WHERE check_number=${sqlText(checkNumber)} AND id_dealer_provider=79;`, ['id']).map((r) => Number(r.id))
  try {
    await login(page)
    await page.goto('/billing/reconciliations')
    await pickDealerAndRange(page, OTHER, '10/01/2026', '11/30/2026')
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    const res = await page.request.post('/api/srs-kpis/billing/reconciliations', {
      data: { idDealer: 664, checkNumber, checkDate: today, amount: 10, notes: null },
    })
    expect(res.status(), await res.text()).toBe(200)
    const id = ((await res.json()) as { id: number }).id

    // Por el enlace de Invoices (`?check=`), con Coral Gables arriba: arriba pasa a Pembroke Pines, el del cheque.
    await page.goto(`/billing/reconciliations?check=${id}`)
    await expect(page.getByRole('heading', { name: `Check ${checkNumber}` })).toBeVisible({ timeout: 30_000 })
    const { scope } = await filtersScope(page)
    await expect(dealersCombo(scope)).toHaveText(new RegExp(`^${DEALER.slice(0, 18)}`), { timeout: 30_000 })
    await expect(page.locator('#recon-check-dealer')).toHaveValue(DEALER)

    // Se cambia el dealer de arriba: el cheque se suelta y la barra queda para el dealer nuevo.
    await pickDealerAndRange(page, OTHER, '10/01/2026', '11/30/2026')
    await expect(page.getByRole('heading', { name: 'New check' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#recon-check-dealer')).toHaveValue(OTHER)
    expect(scalar(`SELECT workflow FROM BILLING WHERE id=${id};`)).toBe('0')
  } finally {
    const checks = created()
    if (checks.length) {
      exec(
        `DELETE FROM LOG_CHANGE WHERE id>${beforeLog} AND id_billing IN (${ids(checks)});
         DELETE FROM BILLING WHERE id IN (${ids(checks)});`,
      )
    }
  }
  expect(created()).toEqual([])
})

/**
 * La misma regla cuando el cheque llega tarde (review del manual, ciclo 2, R1): «Start» en un dealer, y se cambia el de
 * arriba antes de que vuelva la respuesta. Al llegar, el cheque nuevo (del dealer anterior) se suelta y queda Pending.
 */
test('Reconciliations: un cheque que llega después de cambiar de dealer se suelta', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'La regla no depende del tamaño de pantalla')
  test.setTimeout(180_000)
  const OTHER = 'AutoNation Chevrolet Coral Gables'
  const checkNumber = `79${Date.now() % 100_000_000}`
  const beforeLog = Number(scalar('SELECT IFNULL(MAX(id),0) FROM LOG_CHANGE;'))
  const created = () =>
    query(`SELECT id FROM BILLING WHERE check_number=${sqlText(checkNumber)} AND id_dealer_provider=79;`, ['id']).map((r) => Number(r.id))
  try {
    await login(page)
    await openScreen(page)
    await expect(page.getByText('Fill in the check and press Start to select invoices.')).toBeVisible({ timeout: 30_000 })
    // La respuesta de Start queda retenida hasta después de cambiar el dealer.
    let release: () => void = () => {}
    const held = new Promise<void>((r) => (release = r))
    await page.route('**/api/srs-kpis/billing/reconciliations', async (route) => {
      if (route.request().method() !== 'POST') return route.continue()
      const response = await route.fetch()
      await held
      await route.fulfill({ response })
    })
    await page.locator('#recon-check-number').fill(checkNumber)
    await page.locator('#recon-check-amount').fill('10')
    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect.poll(() => created().length, { timeout: 30_000 }).toBe(1)
    await pickDealerAndRange(page, OTHER, '10/01/2026', '11/30/2026')
    await expect(page.locator('#recon-check-dealer')).toHaveValue(OTHER)
    release()
    await page.unrouteAll({ behavior: 'wait' })
    // Llega el cheque del dealer anterior: no queda cargado en la barra del dealer nuevo.
    await expect(page.getByText(`Check ${checkNumber} started`)).toBeVisible({ timeout: 30_000 })
    await expect(page.getByRole('heading', { name: 'New check' })).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('#recon-check-dealer')).toHaveValue(OTHER)
    // Y la barra no conserva los datos del cheque que ya se creó (review del manual, ciclo 3, R1): con ellos, un segundo
    // Start crearía otro cheque igual en el dealer nuevo.
    await expect(page.locator('#recon-check-number')).toHaveValue('')
    await expect(page.locator('#recon-check-amount')).toHaveValue('')
    expect(scalar(`SELECT CONCAT(id_dealer, '/', workflow) FROM BILLING WHERE id=${created()[0]};`)).toBe('664/0')
  } finally {
    const checks = created()
    if (checks.length) {
      exec(
        `DELETE FROM LOG_CHANGE WHERE id>${beforeLog} AND id_billing IN (${ids(checks)});
         DELETE FROM BILLING WHERE id IN (${ids(checks)});`,
      )
    }
  }
  expect(created()).toEqual([])
})

/**
 * El enlace de Invoices sin recargar la página (review del manual, ciclo 3, R2). WO to be Billed deja arriba el dealer
 * del cheque y Reconciliations recuerda otro: al entrar, la pantalla restaura el suyo. El enlace no puede darse por
 * resuelto antes de esa restauración, porque si no el cheque se suelta: arriba tiene que quedar el dealer del cheque.
 */
test('Reconciliations: el enlace de Invoices sin recargar deja cargado su cheque', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'La regla no depende del tamaño de pantalla')
  test.setTimeout(180_000)
  const OTHER = 'AutoNation Chevrolet Coral Gables'
  const checkNumber = `75${Date.now() % 100_000_000}`
  const beforeLog = Number(scalar('SELECT IFNULL(MAX(id),0) FROM LOG_CHANGE;'))
  const created = () =>
    query(`SELECT id FROM BILLING WHERE check_number=${sqlText(checkNumber)} AND id_dealer_provider=79;`, ['id']).map((r) => Number(r.id))
  const push = (url: string) =>
    page.evaluate((u) => (window as unknown as { next: { router: { push: (h: string) => void } } }).next.router.push(u), url)
  try {
    await login(page)
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())
    const res = await page.request.post('/api/srs-kpis/billing/reconciliations', {
      data: { idDealer: 664, checkNumber, checkDate: today, amount: 10, notes: null },
    })
    expect(res.status(), await res.text()).toBe(200)
    const id = ((await res.json()) as { id: number }).id

    // El cheque queda en la caché de la página; Reconciliations recuerda otro dealer.
    await page.goto(`/billing/reconciliations?check=${id}`)
    await expect(page.getByRole('heading', { name: `Check ${checkNumber}` })).toBeVisible({ timeout: 30_000 })
    await pickDealerAndRange(page, OTHER, '10/01/2026', '11/30/2026')
    await expect(page.getByRole('heading', { name: 'New check' })).toBeVisible({ timeout: 30_000 })

    // WO to be Billed, sin recargar, con el dealer del cheque arriba.
    await push('/billing/wo-to-be-billed')
    await expect(page).toHaveURL(/wo-to-be-billed/)
    await pickDealerAndRange(page, DEALER, '10/01/2026', '11/30/2026')

    // El enlace, sin recargar: queda el cheque, con su dealer arriba.
    await push(`/billing/reconciliations?check=${id}`)
    await expect(page.getByRole('heading', { name: `Check ${checkNumber}` })).toBeVisible({ timeout: 30_000 })
    const { scope } = await filtersScope(page)
    await expect(dealersCombo(scope)).toHaveText(new RegExp(`^${DEALER.slice(0, 18)}`), { timeout: 30_000 })
    await page.waitForTimeout(2_000)
    await expect(page.getByRole('heading', { name: `Check ${checkNumber}` })).toBeVisible()
    await expect(page.locator('#recon-check-dealer')).toHaveValue(DEALER)
  } finally {
    const checks = created()
    if (checks.length) {
      exec(
        `DELETE FROM LOG_CHANGE WHERE id>${beforeLog} AND id_billing IN (${ids(checks)});
         DELETE FROM BILLING WHERE id IN (${ids(checks)});`,
      )
    }
  }
  expect(created()).toEqual([])
})

/**
 * El número de la solapa «Checks» es el de la lista que muestra, con sus filtros (Ignacio, 29/11/2026: «¿por qué dice
 * 28 y hay solo 2?»: contaba todos los del rango sin el Status). Con Pending y con All, solapa = contador de la lista.
 * Solo lee.
 */
test('Reconciliations: el número de la solapa Checks es el de la lista', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'La regla no depende del tamaño de pantalla')
  test.setTimeout(180_000)
  await login(page)
  await openScreen(page)
  const tab = page.getByRole('tab', { name: /^Checks/ })
  await tab.click()
  const tabCount = async () => Number(((await tab.innerText()).match(/\((\d+)\)/) ?? [])[1])
  const listCount = async () => {
    const counter = page.locator('main').getByText(/^checks?$/).first().locator('xpath=..')
    return Number(((await counter.innerText()).match(/[\d,]+/) ?? ['NaN'])[0].replace(/,/g, ''))
  }
  for (const status of ['Pending', 'All']) {
    await page.locator('main').getByRole('radio', { name: status, exact: true }).or(page.locator('main').getByRole('button', { name: status, exact: true })).first().click()
    await expect.poll(async () => (await tabCount()) === (await listCount()) && !Number.isNaN(await listCount()), { timeout: 30_000 }).toBe(true)
  }
})

/**
 * El detalle desplegado (las líneas de una invoice) tiene el mismo margen a los dos lados (Ignacio, 29/11/2026: «¿por qué
 * no tiene padding a la derecha?»). Dos causas: la barra azul de 4px de la izquierda y la barra de scroll vertical, que
 * `100cqw` incluye. Por eso corre **con las barras de scroll visibles** (como con mouse) y en pantalla ancha, con la lista
 * entera (que scrollea), y mide hasta donde empieza la barra, no hasta el borde de la tarjeta. Solo lee.
 */
test('Reconciliations: el detalle de líneas tiene margen a la derecha, también con la barra de scroll a la vista', async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Es la vista ancha')
  test.setTimeout(180_000)
  // Un navegador propio, con las barras de scroll a la vista (el de las pruebas las oculta) y pantalla ancha.
  const browser = await chromium.launch({ ignoreDefaultArgs: ['--hide-scrollbars'] })
  try {
    const context = await browser.newContext({ baseURL: testInfo.project.use.baseURL, viewport: { width: 2000, height: 1000 } })
    const page = await context.newPage()
    await login(page)
    await openScreen(page)
    const row = page.locator('main tbody tr').filter({ has: page.getByRole('button', { name: 'Show lines' }) }).first()
    await expect(row).toBeVisible({ timeout: 30_000 })
    await row.getByRole('button', { name: 'Show lines' }).click()
    await expect(page.getByRole('checkbox', { name: /^Select WO / }).first()).toBeVisible({ timeout: 30_000 })
    const m = await page.evaluate(() => {
      const cards = [...document.querySelectorAll<HTMLElement>('main [data-slot="card"]')].filter((c) => c.querySelector('table'))
      const inner = cards.find((c) => c.parentElement?.closest('[data-slot="card"]'))
      const outer = inner?.parentElement?.closest<HTMLElement>('[data-slot="card"]')
      const sc = outer?.querySelector<HTMLElement>('[class*="container-type"]')
      if (!inner || !outer || !sc) return null
      const i = inner.getBoundingClientRect()
      const s = sc.getBoundingClientRect()
      const bar = sc.offsetWidth - sc.clientWidth
      return { bar, left: i.left - s.left - 4, right: s.left + sc.clientWidth - i.right }
    })
    expect(m, 'no se encontró la tabla de líneas dentro de la de invoices').not.toBeNull()
    expect(m!.bar, 'la prueba tiene que correr con la barra vertical a la vista').toBeGreaterThan(0)
    expect(m!.right).toBeGreaterThanOrEqual(6)
    expect(Math.abs(m!.left - m!.right)).toBeLessThanOrEqual(2)
  } finally {
    await browser.close()
  }
})
