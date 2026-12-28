/**
 * Legacy › Reconciliation (plans/plan-reconciliations-v0, T7 y §9.6): el historial de cheques deja de recibir SQL del
 * navegador y toma la empresa de la sesión, y legacy sigue conciliando al lado de PRO. Contra la copia local: legacy en
 * http://srs.com con el usuario de `.env.e2e.local` (Admin Company de Auto Wax, empresa 79).
 *
 * Lo que prueba, con los mismos pedidos que arma `app.binvoice_modal_recon.js`:
 *   1. Paridad: en tres dealers, cada filtro (Check # parcial, Amount, Check Date, Status; y Check Date en el parcial)
 *      devuelve exactamente los cheques que da la consulta de antes, armada acá sobre la copia.
 *   2. Un pedido armado a mano: `dynamicWhere= OR 1=1` y `id_dealer_provider` de otra empresa no cambian nada; un dealer
 *      de otra empresa da la lista vacía; `start` / `length` con texto no rompen la respuesta; un dato inválido da vacío.
 *   3. El alta con un dealer de otra empresa se rechaza, sin tocar la base.
 *   4. La conciliación de punta a punta: alta, tilde de una invoice, Complete y Delete (con la restricción de la 037 y
 *      los triggers de la 038 puestos).
 *
 * Deja la copia como estaba: borra el cheque, su fila y su log, las anotaciones que dejaron los triggers, y recalcula el
 * estado de pago de la invoice tildada.
 */
import { expect, test, type APIRequestContext } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, LEGACY, legacyLogin } from './helpers'
import { exec, ids, mustHave, query, requireLocalDb, scalar, sqlText, unpaidInvoices } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const PROVIDER = 79
const OWN_DEALER = 664
const HISTORY = `${LEGACY}/modulos/billing/api/api.datatable_reconciliation.php`
const RECON = `${LEGACY}/modulos/billing/api/api.reconciliation.php`
const BILLING = `${LEGACY}/modulos/billing/api/api.billing.php`

type Params = Record<string, string | number>

/** La lista del historial como la pide DataTables: devuelve los ids, en orden de id. */
async function history(request: APIRequestContext, params: Params): Promise<number[]> {
  const res = await request.get(HISTORY, {
    params: { tipo: 'inv-list', draw: 1, start: 0, length: 5000, 'order[0][column]': 0, 'order[0][dir]': 'desc', ...params },
  })
  expect(res.ok()).toBe(true)
  const body = (await res.json()) as { data: Array<{ id: number | string }>; recordsTotal: number }
  return body.data.map((r) => Number(r.id)).sort((a, b) => a - b)
}

/** Lo que daba la consulta de antes (el `WHERE` del DAO con el SQL que pegaba el navegador). */
function expected(where: string): number[] {
  return query(
    `SELECT b.id FROM BILLING b WHERE b.estado=1 AND b.id_dealer_provider=${PROVIDER} ${where} ORDER BY b.id;`,
    ['id'],
  ).map((r) => Number(r.id))
}

async function post(request: APIRequestContext, url: string, data: Params) {
  const form: Record<string, string> = {}
  for (const [k, v] of Object.entries(data)) form[`data[${k}]`] = String(v)
  const res = await request.post(url, { form })
  expect(res.ok()).toBe(true)
  return (await res.json()) as { status: string; error: { message: string }; data: { id?: number | string } | null }
}

test('Legacy Reconciliation: el historial filtra con datos, toma la empresa de la sesión y sigue conciliando', async ({ page }) => {
  test.setTimeout(240_000)
  await legacyLogin(page)
  const request = page.request

  // 1. Paridad en tres dealers de la empresa con cheques de los dos estados.
  const dealers = query(
    `SELECT b.id_dealer FROM BILLING b WHERE b.estado=1 AND b.is_partial=0 AND b.id_dealer_provider=${PROVIDER}
       AND EXISTS (SELECT 1 FROM DEALER_REL dr WHERE dr.id_dealer_customer=b.id_dealer AND dr.id_dealer_provider=${PROVIDER} AND dr.estado=1)
     GROUP BY b.id_dealer HAVING COUNT(DISTINCT b.workflow)=2 ORDER BY COUNT(*) DESC LIMIT 3;`,
    ['id'],
  ).map((r) => Number(r.id))
  expect(dealers).toHaveLength(3)

  for (const dealer of dealers) {
    const sample = query(
      `SELECT b.check_number, b.amount, b.fecha FROM BILLING b WHERE b.estado=1 AND b.is_partial=0 AND b.id_dealer=${dealer}
         AND b.id_dealer_provider=${PROVIDER} AND CHAR_LENGTH(b.check_number)>=3 ORDER BY b.id DESC LIMIT 1;`,
      ['check', 'amount', 'fecha'],
    )[0]
    const part = sample.check!.slice(1, 3)
    const base = `AND b.id_dealer=${dealer} AND b.is_partial=0`
    const cases: Array<[Params, string]> = [
      [{}, base],
      [{ check_number_like: part }, `${base} AND b.check_number LIKE ${sqlText(`%${part}%`)}`],
      [{ amount: sample.amount! }, `${base} AND b.amount=${sample.amount}`],
      [{ check_date: sample.fecha! }, `${base} AND b.fecha=${sqlText(sample.fecha)}`],
      [{ workflow: 0 }, `${base} AND b.workflow=0`],
      [{ workflow: 1 }, `${base} AND b.workflow=1`],
      [{ workflow: 1, check_number_like: part }, `${base} AND b.workflow=1 AND b.check_number LIKE ${sqlText(`%${part}%`)}`],
    ]
    for (const [params, where] of cases) {
      expect({ dealer, params, ids: await history(request, { id_dealer: dealer, ...params }) }).toEqual({
        dealer,
        params,
        ids: expected(where),
      })
    }
  }

  // El parcial: Check Date (y sin filtro), con la misma condición del DAO.
  const partial = query(
    `SELECT b.id_dealer, b.fecha FROM BILLING b WHERE b.estado=1 AND b.is_partial=1 AND b.id_dealer_provider=${PROVIDER}
       AND GET_COUNT_INVOICES_IN_BILLING(b.id)>0 ORDER BY b.id DESC LIMIT 1;`,
    ['dealer', 'fecha'],
  )[0]
  if (partial) {
    const where = `AND b.id_dealer=${partial.dealer} AND b.is_partial=1 AND GET_COUNT_INVOICES_IN_BILLING(b.id)>0`
    expect(await history(request, { id_dealer: partial.dealer!, partial: 1 })).toEqual(expected(where))
    expect(await history(request, { id_dealer: partial.dealer!, partial: 1, check_date: partial.fecha! })).toEqual(
      expected(`${where} AND b.fecha=${sqlText(partial.fecha)}`),
    )
  }

  // 2. Pedidos armados a mano.
  const dealer = dealers[0]
  const all = await history(request, { id_dealer: dealer })
  expect(all.length).toBeGreaterThan(0)
  expect(await history(request, { id_dealer: dealer, dynamicWhere: ' OR 1=1' })).toEqual(all)
  const otherProvider = Number(scalar(`SELECT id_dealer_provider FROM BILLING WHERE id_dealer_provider<>${PROVIDER} AND estado=1 LIMIT 1;`))
  expect(await history(request, { id_dealer: dealer, id_dealer_provider: otherProvider })).toEqual(all)
  const foreignDealer = Number(
    scalar(
      `SELECT b.id_dealer FROM BILLING b WHERE b.estado=1 AND b.id_dealer_provider<>${PROVIDER}
         AND NOT EXISTS (SELECT 1 FROM DEALER_REL dr WHERE dr.id_dealer_customer=b.id_dealer AND dr.id_dealer_provider=${PROVIDER} AND dr.estado=1)
       LIMIT 1;`,
    ),
  )
  expect(await history(request, { id_dealer: foreignDealer })).toEqual([])
  expect(await history(request, { id_dealer: foreignDealer, id_dealer_provider: otherProvider })).toEqual([])
  const raw = await request.get(HISTORY, {
    params: { tipo: 'inv-list', draw: 1, start: 'abc', length: "10' OR 1=1", 'order[0][column]': 0, 'order[0][dir]': 'desc', id_dealer: dealer },
  })
  expect(raw.ok()).toBe(true)
  expect(Array.isArray(((await raw.json()) as { data: unknown[] }).data)).toBe(true)
  // Sin dealer, con varios o con uno vacío: la lista sale vacía (review de código R5; antes salían todos los de la empresa).
  for (const noDealer of ['', '0', `${dealer},${dealers[1]}`]) {
    expect({ noDealer, ids: await history(request, { id_dealer: noDealer }) }).toEqual({ noDealer, ids: [] })
    expect({ noDealer, ids: await history(request, { id_dealer: noDealer, partial: 1 }) }).toEqual({ noDealer, ids: [] })
  }
  // Amount con un número que el input acepta: `1e2` encuentra lo mismo que 100 (review de código R14).
  const hundred = expected('AND b.id_dealer=290 AND b.is_partial=0 AND b.amount=100')
  expect(hundred.length).toBeGreaterThan(0)
  expect(await history(request, { id_dealer: 290, amount: '1e2' })).toEqual(hundred)
  expect(await history(request, { id_dealer: 290, amount: '100.0' })).toEqual(hundred)
  const bads: Params[] = [{ amount: "1' OR '1'='1" }, { amount: '10.001' }, { check_date: '2026-02-30' }, { workflow: '1 OR 1=1' }]
  for (const bad of bads) {
    expect({ bad, ids: await history(request, { id_dealer: dealer, ...bad }) }).toEqual({ bad, ids: [] })
  }

  // 3. Alta con un dealer de otra empresa.
  const before = Number(scalar('SELECT MAX(id) FROM BILLING;'))
  const beforeLog = Number(scalar('SELECT IFNULL(MAX(id),0) FROM LOG_CHANGE;'))
  const beforePending = Number(scalar('SELECT IFNULL(MAX(id),0) FROM PAY_STATUS_PENDING;'))
  const today = new Date().toISOString().slice(0, 10)
  const foreignAlta = await post(request, RECON, {
    tipo: 'updatecreate',
    id_dealer: foreignDealer,
    check_number: `E2E-T7-FOREIGN-${Date.now()}`,
    check_amount: '10.00',
    check_date: today,
    estado: 1,
    workflow: 0,
  })
  expect(foreignAlta.status).toBe('fail')
  expect(foreignAlta.error.message).toBe('The dealer is not active for your company')
  // (Que el cheque que se edita sea de la empresa es `billing-legacy-recon-escrituras-sin-empresa`, otro plan: §15.)
  expect(Number(scalar('SELECT MAX(id) FROM BILLING;'))).toBe(before)

  // 4. Punta a punta: alta, tilde, Complete y Delete.
  const OPEN_INVOICE = mustHave(unpaidInvoices(OWN_DEALER, 2), 0, `unpaid work order invoice of dealer ${OWN_DEALER}`).id
  let idCheck = 0
  try {
    const checkNumber = `E2E-T7-${Date.now()}`
    const alta = await post(request, RECON, {
      tipo: 'updatecreate',
      id_dealer: OWN_DEALER,
      check_number: checkNumber,
      check_amount: '123.45',
      check_date: today,
      estado: 1,
      workflow: 0,
    })
    expect(alta.status, alta.error.message).toBe('success')
    idCheck = Number(scalar(`SELECT id FROM BILLING WHERE check_number=${sqlText(checkNumber)} AND id_dealer=${OWN_DEALER} AND estado=1;`))
    expect(idCheck).toBeGreaterThan(before)
    expect(await history(request, { id_dealer: OWN_DEALER, check_number_like: checkNumber, workflow: 0 })).toEqual([idCheck])

    const tick = await post(request, BILLING, { tipo: 'addDeleteItemBilling', id_statement: OPEN_INVOICE, id_reconciliation: idCheck, checked: 1 })
    expect(tick.status, tick.error.message).toBe('success')
    expect(Number(scalar(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing=${idCheck} AND id_statement=${OPEN_INVOICE};`))).toBe(1)
    // El trigger de la 038 anotó la invoice para recalcular su estado de pago.
    expect(Number(scalar(`SELECT COUNT(*) FROM PAY_STATUS_PENDING WHERE id>${beforePending} AND id_statement=${OPEN_INVOICE};`))).toBeGreaterThan(0)

    const complete = await post(request, BILLING, { tipo: 'confirmRecon', id_reconciliation: idCheck, obs: 'e2e T7' })
    expect(complete.status, complete.error.message).toBe('success')
    expect(scalar(`SELECT workflow FROM BILLING WHERE id=${idCheck};`)).toBe('1')
    expect(await history(request, { id_dealer: OWN_DEALER, check_number_like: checkNumber, workflow: 1 })).toEqual([idCheck])

    const remove = await post(request, BILLING, { tipo: 'deteleBill', id_reconciliation: idCheck })
    expect(remove.status, remove.error.message).toBe('success')
    expect(scalar(`SELECT estado FROM BILLING WHERE id=${idCheck};`)).toBe('0')
    expect(await history(request, { id_dealer: OWN_DEALER, check_number_like: checkNumber })).toEqual([])
  } finally {
    const created = query(`SELECT id FROM BILLING WHERE id>${before};`, ['id']).map((r) => Number(r.id))
    if (created.length) {
      exec(
        `DELETE FROM BILLING_WO_REL WHERE id_billing IN (${ids(created)});
         DELETE FROM LOG_CHANGE WHERE id>${beforeLog} AND id_billing IN (${ids(created)});
         DELETE FROM BILLING WHERE id IN (${ids(created)});`,
      )
    }
    exec(
      `DELETE FROM PAY_STATUS_PENDING WHERE id>${beforePending};
       REPLACE INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status, fecha)
         SELECT id, GET_STATEMENT_PAYMENT_STATUS(id), NOW() FROM INVOICE_STATEMENT WHERE id=${OPEN_INVOICE};`,
    )
  }
  expect(Number(scalar('SELECT MAX(id) FROM BILLING;'))).toBe(before)
  expect(Number(scalar(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_statement=${OPEN_INVOICE};`))).toBe(0)
})
