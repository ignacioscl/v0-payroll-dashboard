/**
 * Reconciliations, permisos por API (plans/plan-reconciliations-v0, T11.5 y D17). Dos usuarios de `.env.e2e.local`:
 *
 * - E2E_USER: admin de Auto Wax; le cambia los permisos al rol del otro por la API de Roles, como Roles Admin.
 * - E2E_USER_REPORTS: de Auto Wax, NO admin, con un rol propio y un dealer asignado
 *   (`plans/plan-reunion-juan-18-11/usuario-e2e-reportes.php`).
 *
 * 1. Sin «Invoices > Module Access» (15): todo endpoint de Reconciliations, de lectura y de escritura, da 403.
 * 2. Con el 15 y sin «Edit/Delete Reconciliation» (31): entra y ve los cheques sin poder borrar; no toca un Reconciled
 *    ni un Pending de otro autor (403, y la base queda igual); su propio Pending lo sigue (Save check), pero no lo borra.
 *
 * La sesión externa (un usuario del dealer) no tiene usuario de prueba: la cubren `reconciliation.service.spec.ts` y
 * `reconciliation-facade.service.spec.ts`. Al final el rol queda con los permisos que tenía y la copia, sin los cheques.
 */
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import {
  E2E_MISSING_USER,
  E2E_MISSING_USER_REASON,
  E2E_MISSING_USER_REPORTS,
  E2E_MISSING_USER_REPORTS_REASON,
  E2E_PASSWORD_REPORTS,
  E2E_USER,
  E2E_USER_REPORTS,
  login,
} from './helpers'
import { exec, ids, query, requireLocalDb, scalar, sqlText } from './local-db'

test.skip(E2E_MISSING_USER, E2E_MISSING_USER_REASON)
test.skip(E2E_MISSING_USER_REPORTS, E2E_MISSING_USER_REPORTS_REASON)
requireLocalDb()

const PROVIDER = 79
const MODULE_ACCESS = 15
const EDIT_DELETE = 31
const API = '/api/srs-kpis/billing/reconciliations'
const TODAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date())

async function setPermissions(admin: APIRequestContext, idRol: number, idsRolAccion: number[], checked: boolean) {
  const res = await admin.post(`/api/srs-kpis/roles/${idRol}/permissions`, { data: { idsRolAccion, checked } })
  expect(res.ok(), `roles/${idRol}/permissions ${checked ? '+' : '-'}${idsRolAccion.join(',')}: ${res.status()}`).toBe(true)
}

function userId(login: string): number {
  return Number(scalar(`SELECT id_usuario FROM usuarios WHERE login = ${sqlText(login)};`))
}

/** Un cheque de prueba, grabado directo en la copia (dealer del usuario, empresa 79). */
function insertCheck(idDealer: number, idAutor: number, workflow: 0 | 1, checkNumber: string): number {
  exec(
    `INSERT INTO BILLING (id_autor, id_dealer_provider, id_dealer, check_number, amount, observation, fecha, workflow, is_partial, estado)
     VALUES (${idAutor}, ${PROVIDER}, ${idDealer}, ${sqlText(checkNumber)}, 100.00, NULL, '${TODAY}', ${workflow}, 0, 1);`,
  )
  return Number(scalar(`SELECT id FROM BILLING WHERE check_number = ${sqlText(checkNumber)} AND id_dealer = ${idDealer} AND estado = 1;`))
}

function checkRow(id: number) {
  return query(`SELECT check_number, amount, fecha, workflow, estado, (SELECT COUNT(*) FROM BILLING_WO_REL WHERE id_billing = ${id}) FROM BILLING WHERE id = ${id};`, [
    'checkNumber',
    'amount',
    'fecha',
    'workflow',
    'estado',
    'items',
  ])[0]
}

async function status(page: Page, method: 'get' | 'post' | 'put', url: string, data?: unknown): Promise<number> {
  const res = await page.request[method](url, data === undefined ? undefined : { data })
  return res.status()
}

test('Reconciliations: sin Billing, 403 en todo; sin «Edit/Delete Reconciliation», no borra ni toca lo ajeno', async ({ page, browser }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop', 'API permissions do not depend on the screen size')
  test.setTimeout(180_000)
  const adminContext = await browser.newContext({ baseURL: testInfo.project.use.baseURL })
  const adminPage = await adminContext.newPage()
  await login(adminPage)
  await login(page, E2E_USER_REPORTS, E2E_PASSWORD_REPORTS)
  const me = await (await page.request.get('/api/auth/me')).json()
  expect(me.user.isSystemAdmin, 'E2E_USER_REPORTS must not be an admin').toBe(false)
  const idRol = Number(me.user.idRolSystemV2)
  const had = (me.permissionIds as number[]).filter((id) => id === MODULE_ACCESS || id === EDIT_DELETE)

  const operative = userId(E2E_USER_REPORTS)
  const adminId = userId(E2E_USER)
  const idDealer = Number(scalar(`SELECT id_dealer_asigned FROM USUARIO_ROL_REL WHERE id_usuario = ${operative} AND id_dealer_asigned IS NOT NULL LIMIT 1;`))
  expect(idDealer, 'the test user has a dealer').toBeGreaterThan(0)
  const maxBilling = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM BILLING;'))
  const maxLog = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM LOG_CHANGE;'))
  const maxPending = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM PAY_STATUS_PENDING;'))
  // El guardado de permisos vuelve a escribir las filas del rol (otros ids) y anota cada cambio en su historial.
  const roleRows = query(`SELECT id, id_rol_accion FROM ROL_ACCION_REL WHERE id_rol = ${idRol} ORDER BY id;`, ['id', 'action'])
  const maxRoleLog = Number(scalar('SELECT COALESCE(MAX(id), 0) FROM ROL_ACTIVITY_LOG;'))
  const stamp = String(Date.now()).slice(-6)
  const anyInvoice = Number(scalar(`SELECT id FROM INVOICE_STATEMENT WHERE id_dealer = ${idDealer} AND id_dealer_provider = ${PROVIDER} AND estado = 1 ORDER BY id DESC LIMIT 1;`))
  const fields = { checkNumber: `883${stamp}`, checkDate: TODAY, amount: 10, notes: null }

  try {
    const reconciled = insertCheck(idDealer, adminId, 1, `881${stamp}`)
    const othersPending = insertCheck(idDealer, adminId, 0, `882${stamp}`)
    // 1. Sin Billing (15) ni el 31: todo da 403.
    await setPermissions(adminPage.request, idRol, [MODULE_ACCESS, EDIT_DELETE], false)
    const calls: Array<[string, 'get' | 'post' | 'put', string, unknown?]> = [
      ['config', 'get', `${API}/config`],
      ['list', 'get', `${API}?idDealer=${idDealer}`],
      ['summary', 'get', `${API}/summary?idDealer=${idDealer}`],
      ['open invoices', 'get', `${API}/open-invoices?idDealer=${idDealer}`],
      ['lines', 'get', `${API}/open-invoices/${anyInvoice}/lines?idDealer=${idDealer}`],
      ['detail', 'get', `${API}/${reconciled}`],
      ['items', 'get', `${API}/${reconciled}/items`],
      ['start', 'post', API, { idDealer, ...fields }],
      ['save', 'put', `${API}/${othersPending}`, fields],
      ['add', 'post', `${API}/${othersPending}/items`, { add: [{ idStatement: anyInvoice }] }],
      ['complete', 'post', `${API}/${othersPending}/complete`, { amount: 100, total: 0 }],
      ['delete', 'post', `${API}/${othersPending}/delete`, {}],
    ]
    for (const [name, method, url, data] of calls) expect(await status(page, method, url, data), `without Billing, ${name}`).toBe(403)
    expect(createdBy(operative, maxBilling), 'nothing was created').toEqual([])

    // 2. Con Billing (15), sin «Edit/Delete Reconciliation» (31).
    await setPermissions(adminPage.request, idRol, [MODULE_ACCESS], true)
    const config = (await (await page.request.get(`${API}/config`)).json()) as { canEditAny: boolean }
    expect(config.canEditAny).toBe(false)
    const list = (await (await page.request.get(`${API}?idDealer=${idDealer}&status=1&checkNumber=881${stamp}`)).json()) as {
      results: Array<{ id: number; canEdit: boolean; canDelete: boolean }>
    }
    expect(list.results.map((r) => ({ id: r.id, canEdit: r.canEdit, canDelete: r.canDelete }))).toEqual([{ id: reconciled, canEdit: false, canDelete: false }])

    const before = { reconciled: checkRow(reconciled), othersPending: checkRow(othersPending) }
    for (const id of [reconciled, othersPending]) {
      expect(await status(page, 'put', `${API}/${id}`, { ...fields, checkNumber: `884${stamp}` }), `save ${id}`).toBe(403)
      expect(await status(page, 'post', `${API}/${id}/items`, { add: [{ idStatement: anyInvoice }] }), `add ${id}`).toBe(403)
      expect(await status(page, 'post', `${API}/${id}/complete`, { amount: 100, total: 0 }), `complete ${id}`).toBe(403)
      expect(await status(page, 'post', `${API}/${id}/delete`, {}), `delete ${id}`).toBe(403)
    }
    expect({ reconciled: checkRow(reconciled), othersPending: checkRow(othersPending) }, 'the checks are untouched').toEqual(before)

    // Su propio Pending: lo sigue, pero no lo borra.
    const startRes = await page.request.post(API, { data: { idDealer, ...fields } })
    expect(startRes.status(), await startRes.text()).toBe(200)
    const own = ((await startRes.json()) as { id: number; canEdit: boolean; canDelete: boolean })
    expect({ canEdit: own.canEdit, canDelete: own.canDelete }).toEqual({ canEdit: true, canDelete: false })
    expect(await status(page, 'put', `${API}/${own.id}`, { ...fields, amount: 20 }), 'save own pending').toBe(200)
    expect(await status(page, 'post', `${API}/${own.id}/delete`, {}), 'delete own pending').toBe(403)
    expect(checkRow(own.id).estado).toBe('1')
  } finally {
    // El rol, como estaba; la copia, sin los cheques de la prueba.
    // Por la API primero, como lo haría una persona; si falla, la base se devuelve igual.
    const failed = await (async () => {
      await setPermissions(adminPage.request, idRol, [MODULE_ACCESS, EDIT_DELETE], false)
      if (had.length) await setPermissions(adminPage.request, idRol, had, true)
    })().then(
      () => null,
      (e: Error) => e,
    )
    if (failed) console.warn(`the role was restored only in the database: ${failed.message}`)
    exec(
      `DELETE FROM ROL_ACCION_REL WHERE id_rol = ${idRol};
       ${roleRows.map((r) => `INSERT INTO ROL_ACCION_REL (id, id_rol, id_rol_accion) VALUES (${Number(r.id)}, ${idRol}, ${Number(r.action)});`).join('\n')}
       DELETE FROM ROL_ACTIVITY_LOG WHERE id > ${maxRoleLog} AND id_rol = ${idRol};`,
    )
    const created = query(`SELECT id FROM BILLING WHERE id > ${maxBilling};`, ['id']).map((r) => Number(r.id))
    if (created.length) {
      exec(
        `DELETE FROM BILLING_WO_REL WHERE id_billing IN (${ids(created)});
         DELETE FROM LOG_CHANGE WHERE id > ${maxLog} AND id_billing IN (${ids(created)});
         DELETE FROM BILLING WHERE id IN (${ids(created)});`,
      )
    }
    exec(`DELETE FROM PAY_STATUS_PENDING WHERE id > ${maxPending};`)
    await adminContext.close()
  }
  expect(Number(scalar('SELECT COALESCE(MAX(id), 0) FROM BILLING;'))).toBe(maxBilling)
})

function createdBy(idAutor: number, after: number): number[] {
  return query(`SELECT id FROM BILLING WHERE id > ${after} AND id_autor = ${idAutor};`, ['id']).map((r) => Number(r.id))
}
