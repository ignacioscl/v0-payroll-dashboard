/**
 * Legacy › Billing: eliminar una invoice guarda cómo estaba, y una eliminada no se cobra (plans/plan-reactivar-invoice,
 * §2.6 y §2.7). Contra la copia local, con los mismos pedidos que arma `app.binvoice_main_table_inv.js`.
 *
 *   1. Eliminar una y varias juntas: queda la foto y un solo «Invoice deleted» por invoice; volver a eliminar una que ya lo
 *      estaba no escribe nada.
 *   2. Con un cheque abierto: marcar una eliminada, sola, en una tanda con una activa o por una de sus líneas, da error y no
 *      carga nada. Con las activas, todo como siempre.
 *   3. Mover el cobro de una eliminada vieja da error y no lo pierde; el de una activa se mueve.
 *   4. Guardar desde una pestaña vieja un cheque ya eliminado da error y sigue eliminado.
 *
 * Deja la copia como estaba.
 */
import { expect, test, type APIRequestContext } from '@playwright/test'
import { E2E_MISSING_USER, E2E_MISSING_USER_REASON, LEGACY, legacyLogin } from './helpers'
import { deletedSnapshotsSql, exec, ids, query, requireLocalDb, scalar, sqlText } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
requireLocalDb()

const PROVIDER = 79
const RECON = `${LEGACY}/modulos/billing/api/api.reconciliation.php`
const BILLING = `${LEGACY}/modulos/billing/api/api.billing.php`
const DELETED = 'The Invoice is deleted'

type Params = Record<string, string | number>

async function post(request: APIRequestContext, url: string, data: Params) {
  const form: Record<string, string> = {}
  for (const [k, v] of Object.entries(data)) form[`data[${k}]`] = String(v)
  const res = await request.post(url, { form })
  expect(res.ok()).toBe(true)
  return (await res.json()) as { status: string; error: { message: string } }
}

/** Sin fotos de antes y con su estado de pago al día: la limpieza borra las fotos y recalcula el estado, y así vuelve a lo que había. */
const UNTOUCHED = `
       AND NOT EXISTS (SELECT 1 FROM INVOICE_STATEMENT_DELETED d WHERE d.id_statement=s.id)
       AND EXISTS (SELECT 1 FROM INVOICE_STATEMENT_PAY_STATUS p WHERE p.id_statement=s.id AND p.payment_status=GET_STATEMENT_PAYMENT_STATUS(s.id))`

const count = (sql: string) => Number(scalar(sql))
const estado = (id: number) => count(`SELECT estado FROM INVOICE_STATEMENT WHERE id=${id};`)
const fotos = (id: number) => count(`SELECT COUNT(*) FROM INVOICE_STATEMENT_DELETED WHERE id_statement=${id};`)
const cobros = (check: number) => count(`SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing=${check};`)

test('Legacy Billing: eliminar guarda cómo estaba, y una eliminada no se cobra', async ({ page }) => {
  test.setTimeout(180_000)
  await legacyLogin(page)
  const request = page.request

  // Cuatro invoices de WO sin cobro, de un mismo dealer.
  const dealer = count(
    `SELECT s.id_dealer FROM INVOICE_STATEMENT s JOIN DEALER_REL dr ON dr.id_dealer_customer=s.id_dealer AND dr.id_dealer_provider=${PROVIDER} AND dr.estado=1
      WHERE s.id_dealer_provider=${PROVIDER} AND s.estado=1 AND s.statement_type=2 AND s.id>620000 AND s.fecha_desde>IFNULL(dr.date_freeze,'2000-01-01') AND IS_STATEMENT_PARTIAL_OR_FULL_BILLED(s.id)=0 ${UNTOUCHED}
      GROUP BY s.id_dealer HAVING COUNT(DISTINCT s.id)>=4 ORDER BY s.id_dealer LIMIT 1;`,
  )
  const inv = query(
    `SELECT s.id FROM INVOICE_STATEMENT s WHERE s.id_dealer=${dealer} AND s.id_dealer_provider=${PROVIDER} AND s.estado=1 AND s.statement_type=2 AND s.id>620000
       AND IS_STATEMENT_PARTIAL_OR_FULL_BILLED(s.id)=0 AND EXISTS (SELECT 1 FROM INVOICE_STATEMENT_INV_REL r WHERE r.id_statement=s.id) ${UNTOUCHED} ORDER BY s.id DESC LIMIT 4;`,
    ['id'],
  ).map((r) => Number(r.id))
  expect(inv).toHaveLength(4)
  const [a, b, c, activa] = inv
  const lineOf = (id: number) => count(`SELECT MIN(id) FROM INVOICE_STATEMENT_INV_REL WHERE id_statement=${id};`)

  const maxBilling = count('SELECT MAX(id) FROM BILLING;')
  const maxLog = count('SELECT MAX(id) FROM LOG_CHANGE;')
  const maxPending = count('SELECT IFNULL(MAX(id),0) FROM PAY_STATUS_PENDING;')
  const today = new Date().toISOString().slice(0, 10)
  const logs = (id: number) =>
    count(`SELECT COUNT(*) FROM LOG_CHANGE WHERE id>${maxLog} AND id_invoice_statement=${id} AND desc_cambio='Invoice deleted';`)
  const newCheck = async (suffix: string) => {
    const number = `E2E-DEL-${suffix}-${Date.now()}`
    const res = await post(request, RECON, {
      tipo: 'updatecreate', id_dealer: dealer, check_number: number, check_amount: '100.00', check_date: today, estado: 1, workflow: 0,
    })
    expect(res.status, res.error?.message).toBe('success')
    return { id: count(`SELECT id FROM BILLING WHERE check_number=${sqlText(number)};`), number }
  }

  try {
    // 1. Eliminar: una, y dos juntas con una que ya lo estaba.
    expect((await post(request, BILLING, { tipo: 'deleteStatement', id_statement: a })).status).toBe('success')
    expect([estado(a), fotos(a), logs(a)]).toEqual([0, 1, 1])
    expect((await post(request, BILLING, { tipo: 'deleteStatement', id_statement: 0, ids_statement: `${a},${b},${c}` })).status).toBe('success')
    for (const id of [a, b, c]) expect({ id, r: [estado(id), fotos(id), logs(id)] }).toEqual({ id, r: [0, 1, 1] })
    const lines = count(`SELECT COUNT(*) FROM INVOICE_STATEMENT_INV_REL WHERE id_statement=${b};`)
    expect(
      count(`SELECT COUNT(DISTINCT l.id_statement_inv_rel) FROM INVOICE_STATEMENT_DELETED_LINE l JOIN INVOICE_STATEMENT_DELETED d ON d.id=l.id_statement_deleted WHERE d.id_statement=${b};`),
    ).toBe(lines)

    // 2. Con un cheque abierto.
    const check = await newCheck('A')
    const rechazos: Params[] = [
      { tipo: 'addDeleteItemBilling', id_statement: a, checked: 1 },
      { tipo: 'addDeleteItemBilling', id_statement: 0, ids_statement: `${activa},${a}`, checked: 1 },
      { tipo: 'addDeleteInvStatInvRelBilling', id_invoice_statement_inv_rel: lineOf(a), checked: 1 },
      { tipo: 'addDeleteInvStatInvRelBillingTtk', id_employee: 1, idStatement: a, checked: 1 },
      { tipo: 'addDeleteInvStatInvRelBillingGeneric', id_invoice_statement_inv_rel: lineOf(a), idStatement: a, is_ttk: 0, checked: 1 },
      { tipo: 'addDeleteInvStatInvRelBillingGeneric', id_invoice_statement_inv_rel: 1, idStatement: a, is_ttk: 1, checked: 1 },
    ]
    for (const data of rechazos) {
      const res = await post(request, BILLING, { ...data, id_reconciliation: check.id })
      expect({ data, status: res.status, message: res.error.message }).toEqual({ data, status: 'fail', message: DELETED })
    }
    expect(cobros(check.id)).toBe(0)

    // Una activa: marcar, sacar y volver a marcar, como siempre.
    const activaData = { tipo: 'addDeleteItemBilling', id_statement: activa, id_reconciliation: check.id }
    expect((await post(request, BILLING, { ...activaData, checked: 1 })).status).toBe('success')
    expect(cobros(check.id)).toBe(1)
    expect((await post(request, BILLING, { ...activaData, checked: 0 })).status).toBe('success')
    expect(cobros(check.id)).toBe(0)
    const porLinea = { tipo: 'addDeleteInvStatInvRelBilling', id_invoice_statement_inv_rel: lineOf(activa), id_reconciliation: check.id }
    expect((await post(request, BILLING, { ...porLinea, checked: 1 })).status).toBe('success')
    expect(cobros(check.id)).toBe(1)
    expect((await post(request, BILLING, { ...porLinea, checked: 0 })).status).toBe('success')
    expect(cobros(check.id)).toBe(0)
    expect((await post(request, BILLING, { ...activaData, checked: 1 })).status).toBe('success')

    // 3. Mover. La eliminada con cobro no se puede armar desde la pantalla: se arma acá, como las viejas de PROD.
    const target = await newCheck('B')
    exec(`INSERT INTO BILLING_WO_REL (id_billing, id_statement, nro_billed) VALUES (${check.id}, ${a}, 1);`)
    const relOf = (id: number) => count(`SELECT id FROM BILLING_WO_REL WHERE id_billing=${check.id} AND id_statement=${id};`)
    const mueve = (rels: string) => post(request, BILLING, { tipo: 'moveItems', id_reconciliation: target.id, ids_bill_wo_rel: rels })
    const no = await mueve(`${relOf(activa)},${relOf(a)}`)
    expect([no.status, no.error.message]).toEqual(['fail', DELETED])
    expect([cobros(check.id), cobros(target.id)]).toEqual([2, 0])
    // Un id que no existe: error y no se mueve ninguno. Un 0 suelto se ignora: antes tomaba el primer cobro de la base.
    const inexistente = await mueve(`${relOf(activa)},999999999`)
    expect([inexistente.status, inexistente.error.message]).toEqual(['fail', 'Invoice not found'])
    expect([cobros(check.id), cobros(target.id)]).toEqual([2, 0])
    const total = count('SELECT COUNT(*) FROM BILLING_WO_REL;')
    expect((await mueve('0')).status).toBe('success')
    expect([cobros(check.id), cobros(target.id), count('SELECT COUNT(*) FROM BILLING_WO_REL;')]).toEqual([2, 0, total])
    // El cobro de otra empresa contesta lo mismo que uno que no existe.
    const ajeno = count(`SELECT bw.id FROM BILLING_WO_REL bw JOIN INVOICE_STATEMENT s ON s.id=bw.id_statement WHERE s.id_dealer_provider<>${PROVIDER} LIMIT 1;`)
    const otra = await mueve(String(ajeno))
    expect([otra.status, otra.error.message]).toEqual(['fail', 'Invoice not found'])
    expect((await mueve(String(relOf(activa)))).status).toBe('success')
    expect([cobros(check.id), cobros(target.id)]).toEqual([1, 1])
    // Sacarle el cobro a una eliminada vieja se sigue pudiendo.
    expect((await post(request, BILLING, { tipo: 'addDeleteItemBilling', id_statement: a, id_reconciliation: check.id, checked: 0 })).status).toBe('success')
    expect(cobros(check.id)).toBe(0)

    // 4. El cheque: editar uno activo anda igual; uno eliminado no se guarda.
    const save = (amount: string) =>
      post(request, RECON, {
        tipo: 'updatecreate', id_reconciliation: check.id, id_dealer: dealer, check_number: check.number, check_amount: amount, check_date: today, estado: 1, workflow: 0,
      })
    expect((await save('150.00')).status).toBe('success')
    expect(scalar(`SELECT amount FROM BILLING WHERE id=${check.id};`)).toBe('150.00')
    expect((await post(request, BILLING, { tipo: 'deteleBill', id_reconciliation: check.id })).status).toBe('success')
    const dead = await save('200.00')
    expect([dead.status, dead.error.message]).toEqual(['fail', 'The Check is deleted'])
    expect(scalar(`SELECT CONCAT(estado,' ',amount) FROM BILLING WHERE id=${check.id};`)).toBe('0 150.00')
  } finally {
    exec(
      `DELETE FROM BILLING_WO_REL WHERE id_billing>${maxBilling};
       UPDATE INVOICE_STATEMENT SET estado=1 WHERE id IN (${ids(inv)});
       ${deletedSnapshotsSql(inv)}
       DELETE FROM LOG_CHANGE WHERE id>${maxLog} AND (id_invoice_statement IN (${ids(inv)}) OR id_billing>${maxBilling});
       DELETE FROM BILLING WHERE id>${maxBilling};
       DELETE FROM PAY_STATUS_PENDING WHERE id>${maxPending};
       REPLACE INTO INVOICE_STATEMENT_PAY_STATUS (id_statement, payment_status, fecha)
         SELECT id, GET_STATEMENT_PAYMENT_STATUS(id), NOW() FROM INVOICE_STATEMENT WHERE id IN (${ids(inv)});`,
    )
  }
  for (const id of inv) expect({ id, r: [estado(id), fotos(id)] }).toEqual({ id, r: [1, 0] })
})

test('Legacy Billing: con un cheque abierto, la casilla de una eliminada sale deshabilitada; lo demás, como siempre', async ({ page }) => {
  await legacyLogin(page)
  await page.goto(`${LEGACY}/modulos/billing/php/binvoice_main.php`)
  await page.waitForFunction(() => typeof (window as unknown as { checkColumnInv?: unknown }).checkColumnInv === 'function')
  const disabled = await page.evaluate(() => {
    const w = window as unknown as { checkColumnInv: (d: null, t: null, row: object) => string }
    // Los dos campos los dibuja la pantalla recién al elegir el dealer: acá alcanza con que existan.
    const field = (id: string) => {
      const found = document.getElementById(id) as HTMLInputElement | null
      if (found) return found
      const input = document.createElement('input')
      input.id = id
      return document.body.appendChild(input)
    }
    const check = (idCheck: string, wo: string, estado: number, isPartialBilled: number) => {
      field('id_reconciliation').value = idCheck
      field('wo_nro_inv').value = wo
      const box = document.createElement('div')
      box.innerHTML = w.checkColumnInv(null, null, { id: 1, estado, isPartialBilled, isBilled: 0, billingWoRel: null })
      return box.querySelector('input')!.disabled
    }
    return {
      eliminadaConCheque: check('5', '', 0, 0),
      activaConCheque: check('5', '', 1, 0),
      activaCobradaConCheque: check('5', '', 1, 1),
      activaBuscandoPorWo: check('5', 'LF1', 1, 0),
      eliminadaSinCheque: check('', '', 0, 0),
      activaSinCheque: check('', '', 1, 0),
    }
  })
  expect(disabled).toEqual({
    eliminadaConCheque: true,
    activaConCheque: false,
    activaCobradaConCheque: true,
    activaBuscandoPorWo: true,
    eliminadaSinCheque: false,
    activaSinCheque: false,
  })
})
