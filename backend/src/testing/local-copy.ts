import { execFileSync } from 'child_process'
import { parse } from 'dotenv'
import { readFileSync } from 'fs'
import { join } from 'path'

/**
 * La base de las pruebas de integración: la copia local que dice `backend/.env`, y ninguna otra
 * (plans/plan-pruebas-v0-copia-local-nueva). Ninguna prueba escribe el nombre de una copia: al bajar otra,
 * `mysql-docker/scripts/usar-base-local.sh` cambia el `.env` y todas la usan.
 *
 * **Falta de base = falla, nunca un salto.** Hasta el 27/12/2026 cada prueba comparaba la base con un nombre con fecha y, si no
 * coincidía, se salteaba: 14 archivos dejaron de controlar sin que nadie lo viera.
 *
 * Se llama al cargar el archivo, antes de que exista una conexión. Si tira, Jest no corre ningún hook: ni escribe ni limpia.
 */
const LOCAL_HOSTS = ['127.0.0.1', 'localhost']
const LOCAL_PORT = '3307'
const CONTAINER = 'srs-mariadb'
const COPY = /^srssui5_srs_\d{8}$/
const JOBS_COPY = /^srssui5_srs_jobs_\d{8}$/
const QUERY_TIMEOUT_MS = 20_000
const CONNECTION_KEYS = ['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_DATABASE', 'JOBS_DB_DATABASE'] as const

type Env = Record<string, string | undefined>

export interface LocalCopy {
  db: string
  jobsDb: string
}

/** `container`: el `@@hostname` de la instancia local, para lo que escribe por otra conexión (el PHP de una prueba). */
export type VerifiedCopy = LocalCopy & { container: string }

/** Lo que se puede decidir sin conectarse. `file` es `backend/.env`; `proc`, el entorno con el que corre Jest. */
export function resolveLocalCopy(file: Env, proc: Env): LocalCopy {
  const db = file.DB_DATABASE ?? ''
  const jobsDb = file.JOBS_DB_DATABASE ?? ''
  if (!LOCAL_HOSTS.includes(file.DB_HOST ?? '') || file.DB_PORT !== LOCAL_PORT) {
    throw new Error(`backend/.env no apunta a la base local: ${file.DB_HOST}:${file.DB_PORT} (tiene que ser 127.0.0.1:${LOCAL_PORT})`)
  }
  if (!COPY.test(db)) throw new Error(`DB_DATABASE de backend/.env no es una copia local con fecha: «${db}»`)
  if (!JOBS_COPY.test(jobsDb)) throw new Error(`JOBS_DB_DATABASE de backend/.env no es una base de jobs local con fecha: «${jobsDb}»`)
  for (const key of CONNECTION_KEYS) {
    // dotenv no pisa una variable que ya viene puesta: con otra distinta, la prueba usaría una base y el .env diría otra.
    if (proc[key] !== undefined && proc[key] !== file[key]) {
      throw new Error(`${key} viene puesta en el entorno como «${proc[key]}» y backend/.env dice «${file[key]}»: sacala y volvé a correr`)
    }
  }
  return { db, jobsDb }
}

/** `@@hostname` identifica la instancia: por 127.0.0.1:3307 tiene que ser el contenedor local, con esa base. */
export function assertDestination(seen: string, container: string, db: string): void {
  if (!container || seen !== `${container} ${db}`) {
    throw new Error(`La conexión llega a «${seen}» y tenía que llegar a «${container} ${db}» (contenedor ${CONTAINER})`)
  }
}

function destinationOf(file: Env, db: string): string {
  const script = `const m=require('mysql2/promise');(async()=>{const c=await m.createConnection({host:process.env.H,port:Number(process.env.P),user:process.env.U,password:process.env.W,database:process.env.D,connectTimeout:10000});const [[r]]=await c.query('SELECT @@hostname h, DATABASE() d');process.stdout.write(r.h+' '+r.d);await c.end()})().catch(e=>{process.stderr.write(e.message);process.exit(1)})`
  return execFileSync(process.execPath, ['-e', script], {
    cwd: join(__dirname, '..', '..'),
    env: { ...process.env, H: file.DB_HOST, P: file.DB_PORT, U: file.DB_USERNAME, W: file.DB_PASSWORD, D: db },
    timeout: QUERY_TIMEOUT_MS,
  }).toString()
}

export function localCopy(): VerifiedCopy {
  const file = parse(readFileSync(join(__dirname, '..', '..', '.env')))
  const copy = resolveLocalCopy(file, process.env)
  const container = execFileSync('docker', ['exec', CONTAINER, 'hostname'], { timeout: QUERY_TIMEOUT_MS }).toString().trim()
  assertDestination(destinationOf(file, copy.db), container, copy.db)
  assertDestination(destinationOf(file, copy.jobsDb), container, copy.jobsDb)
  return { ...copy, container }
}

interface Db {
  query(sql: string, params?: unknown[]): Promise<any>
}

/** La copia tiene que traer la migration: si falta la tabla, falla y dice cuál correr. */
export async function assertTable(db: Db, table: string, migration: string): Promise<void> {
  const [r]: Array<{ n: unknown }> = await db.query(
    'SELECT COUNT(*) AS n FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
    [table],
  )
  if (Number(r.n) !== 1) throw new Error(`A la copia local le falta ${table}: corré la migration ${migration}`)
}

/** Lo que los triggers de la migration 038 anotan en PAY_STATUS_PENDING, por la clave con que lo anotan. */
export interface PendingKeys {
  id_statement?: number[]
  id_statement_inv_rel?: number[]
  id_billing?: number[]
  id_invoice?: number[]
  id_employee_work?: number[]
}

/**
 * Con esto arranca toda marca «lo creado después de este id» (`let maxLog = NO_MARK`). Si el `beforeAll` se corta antes de leerla,
 * la limpieza igual corre: con 0 borraría lo que ya estaba en la base; con esto no encuentra nada. Lo controla
 * `local-copy.boundary.spec.ts`.
 */
export const NO_MARK = Number.MAX_SAFE_INTEGER

/** Se toma antes de la primera escritura de la prueba. */
export async function pendingMark(db: Db): Promise<number> {
  const [r]: Array<{ m: unknown }> = await db.query('SELECT COALESCE(MAX(id), 0) AS m FROM PAY_STATUS_PENDING')
  return Number(r.m)
}

/** Después de la última escritura de la limpieza: borra lo que anotaron los triggers por lo que tocó la prueba, y nada más. */
export async function clearPending(db: Db, mark: number, keys: PendingKeys): Promise<void> {
  for (const [column, ids] of Object.entries(keys) as Array<[keyof PendingKeys, number[] | undefined]>) {
    if (!ids?.length) continue
    await db.query(`DELETE FROM PAY_STATUS_PENDING WHERE id > ? AND ${column} IN (${ids.map(() => '?').join(', ')})`, [mark, ...ids])
  }
}
