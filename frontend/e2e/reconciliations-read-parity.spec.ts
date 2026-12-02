/**
 * Lectura de Reconciliations: PRO contra el historial de legacy (plans/plan-reconciliations-v0, T11.4). Fuera del gate:
 * corre contra http://srs.com y http://pro.srs.com locales y la copia local, con el usuario de `.env.e2e.local` (Admin
 * Company de Auto Wax, empresa 79). Solo en `desktop`: no mira pantalla. No escribe nada.
 *
 * 1. Para tres dealers con cheques de los dos estados, la lista de PRO (todas las páginas, sin rango ni filtros) contra
 *    el historial del modal de legacy (`api.datatable_reconciliation.php`, el mismo pedido que arma
 *    `app.binvoice_modal_recon.js`): los mismos cheques y, por cheque, Check #, Check Date, Amount, Total
 *    (`amountAdded`), estado y Notes, al centavo. Las tarjetas de PRO contra lo que suman esas filas.
 * 2. El cheque 3445 (el de las 9 filas repetidas que limpió la 037) es de otra empresa: PRO y legacy no se lo muestran al
 *    usuario de Auto Wax, y su total en la base es 9.725,00.
 *
 * El resultado queda en `test-results/reconciliations-read-parity.md` y se copia a AVANCE.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, LEGACY, legacyLogin, login } from './helpers'
import { localDbMissing, query, scalar } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
const dbMissing = localDbMissing()
test.skip(dbMissing != null, dbMissing ?? '')

const PROVIDER = 79
const CHECK_3445 = 3445
const API = '/api/srs-kpis/billing/reconciliations'
const HISTORY = `${LEGACY}/modulos/billing/api/api.datatable_reconciliation.php`
const BILLING = `${LEGACY}/modulos/billing/api/api.billing.php`
const PAGE_SIZE = 200

/** `notes` sin el espacio de los costados: la base guarda algunas con un salto de línea al final y PRO lo saca (no se ve). */
type Row = { id: number; checkNumber: string; checkDate: string; amount: string; total: string; status: number; notes: string }
type LegacyRow = Row & { rawNotes: string }

const cents = (v: number | string | null) => Math.round(Number(v ?? 0) * 100)
const money = (v: number | string | null) => (cents(v) / 100).toFixed(2)

async function legacyRows(page: Page, idDealer: number): Promise<LegacyRow[]> {
  const res = await page.request.get(HISTORY, {
    params: { tipo: 'inv-list', draw: 1, start: 0, length: 5000, 'order[0][column]': 0, 'order[0][dir]': 'desc', id_dealer: idDealer },
  })
  expect(res.ok()).toBe(true)
  const body = (await res.json()) as {
    data: Array<{ id: string; checkNumber: string | null; fecha: string; amount: string | null; amountAdded: string | null; workflow: string; observation: string | null }>
  }
  return body.data
    .map((r) => ({
      id: Number(r.id),
      checkNumber: r.checkNumber ?? '',
      checkDate: r.fecha,
      amount: money(r.amount),
      total: money(r.amountAdded),
      status: Number(r.workflow),
      notes: (r.observation ?? '').trim(),
      rawNotes: r.observation ?? '',
    }))
    .sort((a, b) => a.id - b.id)
}

async function proRows(page: Page, idDealer: number): Promise<Row[]> {
  const out: Row[] = []
  for (let p = 1; ; p++) {
    const res = await page.request.get(`${API}?idDealer=${idDealer}&page=${p}&pageSize=${PAGE_SIZE}`)
    expect(res.status(), await res.text()).toBe(200)
    const body = (await res.json()) as {
      results: Array<{ id: number; checkNumber: string | null; checkDate: string; amount: number; total: number; status: number; notes: string | null }>
      hasMore: boolean
    }
    out.push(
      ...body.results.map((r) => ({
        id: r.id,
        checkNumber: r.checkNumber ?? '',
        checkDate: r.checkDate,
        amount: money(r.amount),
        total: money(r.total),
        status: r.status,
        notes: (r.notes ?? '').trim(),
      })),
    )
    if (!body.hasMore) break
  }
  return out.sort((a, b) => a.id - b.id)
}

test('Reconciliations: la lista y las tarjetas de PRO dan lo mismo que el historial de legacy, al centavo', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Reading parity does not depend on the screen size')
  test.setTimeout(300_000)
  await login(page)
  await legacyLogin(page)

  const dealers = query(
    `SELECT b.id_dealer FROM BILLING b WHERE b.estado=1 AND b.is_partial=0 AND b.id_dealer_provider=${PROVIDER}
       AND EXISTS (SELECT 1 FROM DEALER_REL dr WHERE dr.id_dealer_customer=b.id_dealer AND dr.id_dealer_provider=${PROVIDER} AND dr.estado=1)
     GROUP BY b.id_dealer HAVING COUNT(DISTINCT b.workflow)=2 ORDER BY COUNT(*) DESC LIMIT 3;`,
    ['id'],
  ).map((r) => Number(r.id))
  expect(dealers).toHaveLength(3)

  const lines: string[] = []
  let trimmedNotes = 0
  for (const dealer of dealers) {
    const legacy = await legacyRows(page, dealer)
    const pro = await proRows(page, dealer)
    expect(pro.map((r) => r.id), `dealer ${dealer}: the same checks`).toEqual(legacy.map((r) => r.id))
    const byId = new Map<number, Row>(legacy.map((r) => [r.id, { ...r, rawNotes: undefined } as Row]))
    for (const r of byId.values()) delete (r as Partial<LegacyRow>).rawNotes
    trimmedNotes += legacy.filter((r) => r.rawNotes !== r.notes).length
    const diffs = pro.filter((r) => JSON.stringify(r) !== JSON.stringify(byId.get(r.id)))
    expect(diffs.slice(0, 5).map((r) => ({ pro: r, legacy: byId.get(r.id) })), `dealer ${dealer}: every check is the same`).toEqual([])

    const sumRes = await page.request.get(`${API}/summary?idDealer=${dealer}`)
    expect(sumRes.status()).toBe(200)
    const cards = (await sumRes.json()) as { checks: number; pending: number; withBalance: number; amount: number; total: number; balance: number }
    const expected = {
      checks: legacy.length,
      pending: legacy.filter((r) => r.status === 0).length,
      withBalance: legacy.filter((r) => cents(r.amount) !== cents(r.total)).length,
      amount: legacy.reduce((a, r) => a + cents(r.amount), 0),
      total: legacy.reduce((a, r) => a + cents(r.total), 0),
      balance: legacy.reduce((a, r) => a + cents(r.amount) - cents(r.total), 0),
    }
    expect({ ...cards, amount: cents(cards.amount), total: cents(cards.total), balance: cents(cards.balance) }, `dealer ${dealer}: the cards`).toEqual(expected)
    lines.push(
      `| ${dealer} | ${legacy.length} / ${pro.length} | ${money(expected.amount / 100)} | ${money(expected.total / 100)} | ${money(expected.balance / 100)} | ${expected.pending} | ${expected.withBalance} | igual |`,
    )
  }

  // 2. El cheque 3445 es de otra empresa (188), no de la del usuario: PRO y legacy no lo muestran, y su total, el que
  // leen los dos, es 9.725,00 con las repetidas ya limpias (037).
  const provider3445 = Number(scalar(`SELECT id_dealer_provider FROM BILLING WHERE id=${CHECK_3445};`))
  expect(provider3445).not.toBe(PROVIDER)
  const proCheck = await page.request.get(`${API}/${CHECK_3445}`)
  expect(proCheck.status()).toBe(404)
  const legacyCheck = await page.request.post(BILLING, { form: { 'data[tipo]': 'get-bill-by-id', 'data[id_reconciliation]': String(CHECK_3445) } })
  const legacyBody = (await legacyCheck.json()) as { status: string; error: { message: string } }
  expect({ status: legacyBody.status, message: legacyBody.error?.message }).toEqual({ status: 'fail', message: 'Check not found' })
  const total3445 = money(scalar(`SELECT GET_TOTAL_BY_BILLING(${CHECK_3445});`))
  expect(total3445).toBe('9725.00')

  const file = resolve(__dirname, '../test-results/reconciliations-read-parity.md')
  mkdirSync(resolve(file, '..'), { recursive: true })
  writeFileSync(
    file,
    [
      `Lectura PRO ↔ legacy en Reconciliations — empresa ${PROVIDER}, ${new Date().toISOString().slice(0, 10)}`,
      '',
      '| Dealer | Cheques legacy / PRO | Amount | Total aplicado | Balance | Pending | Con saldo | Resultado |',
      '|---|---|---|---|---|---|---|---|',
      ...lines,
      '',
      `Cheque ${CHECK_3445}: es de la empresa ${provider3445}; PRO da 404 y legacy «Check not found» al usuario de la empresa ${PROVIDER}. Total en la base: ${total3445}.`,
      '',
      `Notes con espacio o salto de línea a los costados (PRO lo saca, no se ve): ${trimmedNotes}.`,
      '',
    ].join('\n'),
  )
})

/**
 * T11.4, D11: «Open invoices» de Reconciliations contra el reporte Open Invoices, para el mismo dealer. El reporte tiene
 * su propia regla (`open-invoices.repository.ts:81-106`), que no se toca: deja afuera las invoices posteriores al «As of»
 * y las que no pueden deber nada (solo líneas `only_timecard` o en $0). La diferencia esperada es exactamente lo abierto
 * de esas invoices: con ellas afuera, los dos dan lo mismo al centavo.
 */
test('Reconciliations: «Open invoices» contra el reporte Open Invoices, con la diferencia esperada (D11)', async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'Reading parity does not depend on the screen size')
  test.setTimeout(300_000)
  await login(page)
  const AS_OF = '2026-11-22' // el domingo siguiente a la copia del 12/11: entran todas las invoices de la copia
  const dealers = [664, 290, 301]
  const lines: string[] = []
  for (const dealer of dealers) {
    // Reconciliations: todas las páginas, sin rango ni cheque. Con `includeZero=1` (el switch «Hide $0 invoices» apagado,
    // plan ocultar-invoices-en-cero): el universo entero, como antes de ese switch.
    const recon = new Map<number, number>()
    for (let p = 1; ; p++) {
      const res = await page.request.get(`${API}/open-invoices?idDealer=${dealer}&page=${p}&pageSize=${PAGE_SIZE}&includeZero=1`)
      expect(res.status(), await res.text()).toBe(200)
      const body = (await res.json()) as { results: Array<{ idStatement: number; open: number }>; hasMore: boolean }
      for (const r of body.results) recon.set(r.idStatement, cents(r.open))
      if (!body.hasMore) break
    }
    // El reporte, para el mismo dealer.
    const rep = await page.request.get(`/api/srs-kpis/kpis/billing/open-invoices?asOf=${AS_OF}&idDealer=${dealer}`)
    expect(rep.status(), await rep.text()).toBe(200)
    const report = cents(((await rep.json()) as { totals: { total: number } }).totals.total)
    // Las que el reporte toma (su regla de candidatas, leída de la base).
    const reportable = new Set(
      query(
        `SELECT s.id FROM INVOICE_STATEMENT s WHERE s.id_dealer_provider = ${PROVIDER} AND s.estado = 1 AND s.id_dealer = ${dealer}
            AND (CASE WHEN s.statement_type IN (5,6) AND s.fecha_hasta IS NOT NULL THEN s.fecha_hasta <= '${AS_OF}'
                      ELSE s.fecha_create < DATE_ADD('${AS_OF}', INTERVAL 1 DAY) END)
            AND EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement = s.id AND IFNULL(r.only_timecard, 0) = 0
                  AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL bw JOIN BILLING b ON b.id = bw.id_billing AND b.estado = 1 WHERE bw.id_statement_inv_rel = r.id)
                  AND (IFNULL(r.amount, 0) <> 0
                       OR EXISTS (SELECT 1 FROM INVOICE_SERVICE_REL isr WHERE isr.id_invoice = r.id_invoice AND isr.id_service_invoice = r.id_invoice_service
                                    AND isr.price * IFNULL(isr.qty, 1) <> 0)
                       OR EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL r2 JOIN BILLING_WO_REL bw2 ON bw2.id_statement_inv_rel = r2.id
                                    JOIN BILLING b2 ON b2.id = bw2.id_billing AND b2.estado = 1 WHERE r2.id_statement = s.id)));`,
        ['id'],
      ).map((r) => Number(r.id)),
    )
    let inReport = 0
    let outside = 0
    let outsideCount = 0
    for (const [sid, open] of recon) {
      if (reportable.has(sid)) inReport += open
      else {
        outside += open
        outsideCount++
      }
    }
    expect({ dealer, inReport }, `dealer ${dealer}: without the invoices the report leaves out, the same open money`).toEqual({ dealer, inReport: report })
    lines.push(
      `| ${dealer} | ${recon.size} | ${money(inReport / 100 + outside / 100)} | ${money(report / 100)} | ${outsideCount} invoices, ${money(outside / 100)} | igual sin esas |`,
    )
  }
  const file = resolve(__dirname, '../test-results/reconciliations-open-vs-report.md')
  mkdirSync(resolve(file, '..'), { recursive: true })
  writeFileSync(
    file,
    [
      `«Open invoices» de Reconciliations ↔ reporte Open Invoices (As of ${AS_OF}) — empresa ${PROVIDER}`,
      '',
      '| Dealer | Invoices abiertas en Reconciliations | Abierto en Reconciliations | Total del reporte | Las que el reporte deja afuera (D11) | Resultado |',
      '|---|---|---|---|---|---|',
      ...lines,
      '',
    ].join('\n'),
  )
})
