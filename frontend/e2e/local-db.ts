/**
 * La copia local de la base (MariaDB del contenedor `srs-mariadb`), para los e2e que tienen que leer lo que la pantalla escribió o
 * **dejar todo como estaba** al terminar (plans/plan-wo-to-be-billed-v0, T11: «Los e2e no dejan datos»). Es la base de
 * `backend/.env`, la misma que usa Pro: ninguna prueba escribe el nombre de una copia (plans/plan-pruebas-v0-copia-local-nueva).
 *
 * La pantalla escribe por HTTP y la limpieza va por SQL: tienen que ser la misma base. `requireLocalDb()` lo comprueba antes de
 * que el e2e toque nada, y sin eso `exec` no escribe. Si algo no coincide, falla; no se saltea.
 *
 * Solo para valores que arma la prueba (ids y textos propios); los textos pasan por `sqlText`.
 */
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { lookup } from 'node:dns/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseEnv } from 'node:util'
import { test, type Browser } from '@playwright/test'
import { E2E_PASSWORD, E2E_USER, LEGACY, legacyLogin, login } from './helpers'

const CONTAINER = 'srs-mariadb'
const LOCAL_PORT = '3307'
const COPY = /^srssui5_srs_\d{8}$/
const HTTP_TIMEOUT_MS = 30_000
const CHECK_TIMEOUT_MS = 240_000
const EXPENSES_COMPANY = 34 // GENERIC_DATA: las compañías de Expenses
/** El login original mientras dura la comprobación: si la corrida se corta en el medio, la siguiente lo devuelve. */
const PENDING_LOGIN = join(tmpdir(), 'srs-e2e-login-original.json')

let localDb: string | null = null
let verified = false

/** La base de `backend/.env`; tira si no es una copia local con fecha. */
function dbName(): string {
  if (localDb) return localDb
  const file = readFileSync(resolve(__dirname, '../../backend/.env'), 'utf8')
  const env = parseEnv(file)
  const value = (key: string) => {
    // Repetida, cada lector podría quedarse con una distinta.
    if ((file.match(new RegExp(`^\\s*(?:export\\s+)?${key}\\s*=`, 'gm')) ?? []).length > 1) throw new Error(`backend/.env has ${key} more than once`)
    return env[key] ?? ''
  }
  const [host, port, db] = [value('DB_HOST'), value('DB_PORT'), value('DB_DATABASE')]
  if (!['127.0.0.1', 'localhost'].includes(host) || port !== LOCAL_PORT || !COPY.test(db)) {
    throw new Error(`backend/.env does not point to a local copy: ${host}:${port}/${db}`)
  }
  localDb = db
  return db
}

function run(sql: string, db = dbName()): string {
  return execFileSync(
    'docker',
    ['exec', '-i', CONTAINER, 'sh', '-c', `mysql -u root -p"$MYSQL_ROOT_PASSWORD" -N -B --default-character-set=utf8mb4 ${db}`],
    { input: sql, timeout: 60_000 },
  ).toString()
}

/** Devuelve el login en la copia donde se cambió (aunque `.env` ya diga otra), y solo si la fila todavía tiene el de la comprobación. */
function restoreLogin(): void {
  if (!existsSync(PENDING_LOGIN)) return
  const saved = JSON.parse(readFileSync(PENDING_LOGIN, 'utf8')) as { db: string; id: number; login: string; token: string }
  if (!COPY.test(saved.db)) throw new Error(`${PENDING_LOGIN} does not name a local copy: ${saved.db}`)
  const exists = run(`SELECT COUNT(*) FROM information_schema.TABLES WHERE TABLE_SCHEMA = '${saved.db}' AND TABLE_NAME = 'usuarios';`).trim() === '1'
  if (exists) {
    const where = `id_usuario = ${Number(saved.id)} AND login = ${sqlText(saved.token)}`
    run(`UPDATE usuarios SET login = ${sqlText(saved.login)} WHERE ${where};`, saved.db)
    if (run(`SELECT COUNT(*) FROM usuarios WHERE ${where};`, saved.db).trim() !== '0') throw new Error(`The login of user ${saved.id} was not restored in ${saved.db}`)
  }
  rmSync(PENDING_LOGIN)
}

async function assertLoopback(url: string): Promise<void> {
  const { address } = await lookup(new URL(url).hostname)
  if (!['127.0.0.1', '::1'].includes(address)) throw new Error(`${url} is not this computer (${address})`)
}

/**
 * Prueba que legacy, Pro → PHP y Pro → Nest usan esta misma base, sin deducirlo de la configuración:
 * - le cambia el login al usuario del e2e por uno al azar y entra con ese. El login busca por igualdad exacta
 *   (`UsuarioDao::login`), así que en otra base el usuario no existe: no entra y no graba nada;
 * - agrega una compañía de Expenses con un texto al azar y la busca por Nest (solo lectura).
 */
async function checkDestinations(browser: Browser): Promise<void> {
  const baseURL = test.info().project.use.baseURL ?? ''
  await assertLoopback(baseURL)
  await assertLoopback(LEGACY)
  const port = execFileSync('docker', ['port', CONTAINER, '3306'], { timeout: 20_000 }).toString()
  if (!port.split('\n').some((l) => l.endsWith(`:${LOCAL_PORT}`))) throw new Error(`${CONTAINER} does not publish port ${LOCAL_PORT}`)
  restoreLogin()

  const users = query(`SELECT id_usuario, id_contratista_owner, login FROM usuarios WHERE login = ${sqlText(E2E_USER)} AND estado = 1;`, ['id', 'company', 'login'])
  if (users.length !== 1) throw new Error(`E2E_USER must be one active user of the local copy ${dbName()} (found ${users.length})`)
  const idUser = Number(users[0].id)
  const token = `e2e.${randomBytes(12).toString('hex')}`
  const pro = await browser.newContext({ baseURL })
  const legacy = await browser.newContext()
  try {
    writeFileSync(PENDING_LOGIN, JSON.stringify({ db: dbName(), id: idUser, login: users[0].login, token }))
    try {
      run(`UPDATE usuarios SET login = ${sqlText(token)} WHERE id_usuario = ${idUser};`)
      await legacyLogin(await legacy.newPage(), token, E2E_PASSWORD).catch((e: Error) => {
        throw new Error(`Legacy (${LEGACY}) does not use ${dbName()}, or the password of E2E_USER is wrong: ${e.message.split('\n')[0]}`)
      })
      await login(await pro.newPage(), token, E2E_PASSWORD).catch((e: Error) => {
        throw new Error(`Pro (${baseURL}) does not log in against ${dbName()}: ${e.message.split('\n')[0]}`)
      })
    } finally {
      restoreLogin()
    }
    try {
      run(`INSERT INTO GENERIC_DATA (id_categoria, id_dealer_provider, name, type, estado)
           VALUES (${EXPENSES_COMPANY}, ${Number(users[0].company)}, ${sqlText(token)}, 1, 1);`)
      const res = await pro.request.get(`/api/srs-kpis/expenses/companies?term=${token}`, { timeout: HTTP_TIMEOUT_MS })
      const text = await res.text()
      if (!res.ok()) throw new Error(`Nest answered ${res.status()} to the list of Expenses companies (E2E_USER needs Expenses): ${text.slice(0, 200)}`)
      if (!text.includes(`"${token}"`)) throw new Error(`Nest does not use ${dbName()}: restart the backend of Pro and run again`)
    } finally {
      run(`DELETE FROM GENERIC_DATA WHERE name = ${sqlText(token)} AND id_categoria = ${EXPENSES_COMPANY};`)
    }
  } finally {
    await pro.close()
    await legacy.close()
  }
}

/**
 * Va arriba de todo en cada archivo que usa la copia, antes de sus `beforeAll`. No es un proyecto del que dependan los demás: el
 * resto de los e2e corre sin base local.
 */
export function requireLocalDb(): void {
  test.beforeAll('the screens and the cleanup use the same local copy', async ({ browser }) => {
    test.setTimeout(CHECK_TIMEOUT_MS)
    if (verified) return
    await checkDestinations(browser)
    verified = true
  })
}

/** Filas como objetos (`NULL` → null); todo llega como texto. */
export function query(sql: string, columns: string[]): Array<Record<string, string | null>> {
  return run(sql)
    .split('\n')
    .filter((l) => l.length > 0)
    .map((line) => {
      const cells = line.split('\t')
      return Object.fromEntries(columns.map((c, i) => [c, cells[i] === 'NULL' ? null : (cells[i] ?? null)]))
    })
}

/** Un solo valor (la primera columna de la primera fila). */
export function scalar(sql: string): string | null {
  return query(sql, ['v'])[0]?.v ?? null
}

/** Sentencias que escriben (cada una termina en `;`). Sin `requireLocalDb()` aprobado no escribe, tampoco para limpiar. */
export function exec(sql: string): void {
  if (!verified) throw new Error('requireLocalDb() did not pass: nothing is written')
  run(sql)
}

/** Un texto entre comillas para SQL (o NULL). */
export function sqlText(value: string | null): string {
  if (value == null) return 'NULL'
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "''")}'`
}

export function ids(values: number[]): string {
  if (!values.length) return 'NULL'
  if (!values.every((v) => Number.isInteger(v))) throw new Error('ids must be integers')
  return values.join(',')
}

/**
 * Borra las fotos que guarda «Delete invoice» (`INVOICE_STATEMENT_DELETED`, migration 053): apuntan a la invoice y a su Log con
 * ON DELETE RESTRICT, así que van antes que ellos. Para la limpieza de los e2e que eliminan invoices.
 */
export function deletedSnapshotsSql(statements: number[]): string {
  const list = ids(statements)
  return `DELETE l FROM INVOICE_STATEMENT_DELETED_LINE l JOIN INVOICE_STATEMENT_DELETED d ON d.id = l.id_statement_deleted WHERE d.id_statement IN (${list});
     DELETE FROM INVOICE_STATEMENT_DELETED WHERE id_statement IN (${list});`
}

/**
 * Con esto arranca toda marca «lo creado después de este id» (`let maxLog = NO_MARK`): si el `beforeAll` se corta antes de leerla, el
 * `afterAll` corre igual, y con 0 borraría lo que ya estaba. Lo controla `backend/src/testing/local-copy.boundary.spec.ts`.
 */
export const NO_MARK = Number.MAX_SAFE_INTEGER

/** Lo que los triggers de la migration 038 anotan en PAY_STATUS_PENDING. Se toma antes de la primera escritura. */
export const pendingMark = (): number => Number(scalar('SELECT COALESCE(MAX(id), 0) FROM PAY_STATUS_PENDING;'))

/** Después de la última escritura de la limpieza: lo que anotaron los triggers por estas invoices y WO, y nada más. */
export function clearPending(mark: number, keys: { statements?: number[]; workOrders?: number[] }): void {
  exec(`DELETE FROM PAY_STATUS_PENDING WHERE id > ${Number(mark)}
          AND (id_statement IN (${ids(keys.statements ?? [])}) OR id_invoice IN (${ids(keys.workOrders ?? [])}));`)
}

// ------------------------------------------------------------------ datos vigentes de la copia

/** `2026-11-30` → `11/30/2026`, como lo piden los calendarios. */
export const mdy = (ymd: string): string => `${ymd.slice(5, 7)}/${ymd.slice(8, 10)}/${ymd.slice(0, 4)}`

export function addDays(ymd: string, days: number): string {
  return new Date(Date.parse(`${ymd}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10)
}

/** El último día con trabajo de verdad en la copia (más de 100 WO): después puede haber alguna WO suelta, cargada a mano para probar. */
export function lastWorkDay(provider = 79): string {
  const day = scalar(
    `SELECT DATE(fecha_alta) AS d FROM INVOICE
      WHERE id_dealer_provider = ${Number(provider)} AND estado = 1 AND fecha_alta >= (SELECT MAX(fecha_alta) - INTERVAL 60 DAY FROM INVOICE)
      GROUP BY d HAVING COUNT(*) > 100 ORDER BY d DESC LIMIT 1;`,
  )
  if (!day) throw new Error(`Company ${provider} has no day with more than 100 work orders in the local copy`)
  return day
}

export type UnpaidInvoice = { id: number; nro: string; from: string; to: string; lines: number }

/**
 * Invoices activas de un dealer sin ningún cobro, con importe y con su estado de pago ya calculado; primero las de más líneas. Las
 * invoices de una prueba que escribe se eligen acá y no por id: en PROD se cobran, y la copia siguiente ya las trae pagadas.
 * `type`: 1 individual, 2 by Services, 5 TTK, 6 Generic. Con `discount`, el total puede ser $0: el descuento la puede cubrir entera.
 */
export function unpaidInvoices(
  dealer: number,
  type: 1 | 2 | 5 | 6,
  { minLines = 1, punches, discount = false, provider = 79 }: { minLines?: number; punches?: boolean; discount?: boolean; provider?: number } = {},
): UnpaidInvoice[] {
  return query(
    `SELECT s.id, s.full_nro, DATE_FORMAT(s.fecha_desde, '%Y-%m-%d'), DATE_FORMAT(s.fecha_hasta, '%Y-%m-%d'), COUNT(r.id) AS n
       FROM INVOICE_STATEMENT s JOIN INVOICE_STATEMENT_INV_REL r ON r.id_statement = s.id
       JOIN INVOICE_STATEMENT_PAY_STATUS p ON p.id_statement = s.id AND p.payment_status = 0
      WHERE s.id_dealer_provider = ${Number(provider)} AND s.id_dealer = ${Number(dealer)} AND s.estado = 1 AND s.statement_type = ${Number(type)}
        AND GET_STATEMENT_PAYMENT_STATUS(s.id) = 0 ${discount ? 'AND s.discount > 0' : ''}
        AND NOT EXISTS (SELECT 1 FROM BILLING_WO_REL b WHERE b.id_statement = s.id)
        ${discount ? '' : 'AND GET_TOTAL_BY_STATEMENT(s.id, s.discount, NULL, s.discount_type, NULL) > 0'}
      GROUP BY s.id
     HAVING n >= ${Number(minLines)} ${punches === undefined ? '' : `AND COUNT(r.id_employee_work) ${punches ? '>' : '='} 0`}
      ORDER BY n DESC, s.id DESC;`,
    ['id', 'nro', 'from', 'to', 'lines'],
  ).map((r) => ({ id: Number(r.id), nro: String(r.nro), from: String(r.from), to: String(r.to), lines: Number(r.lines) }))
}

/** El elemento `i`; si no está, dice qué falta en la copia en vez de fallar más adelante. */
export function mustHave<T>(list: T[], i: number, what: string): T {
  const found = list[i]
  if (found === undefined) throw new Error(`The local copy has no ${what}`)
  return found
}
