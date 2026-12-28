import { existsSync, readdirSync, readFileSync, statSync } from 'fs'
import { join, relative } from 'path'

/**
 * Ninguna prueba nombra una copia de la base ni se saltea por falta de base (plans/plan-pruebas-v0-copia-local-nueva).
 *
 * Hasta el 27/12/2026, 14 pruebas de integración pedían por su nombre copias del 30/10, 07/11 y 12/11. Con Pro en la del 04/12 se
 * salteaban con un aviso, y durante semanas no controlaron nada.
 */
const SRC = join(__dirname, '..')
const E2E = join(__dirname, '..', '..', '..', 'frontend', 'e2e') // no está en la imagen del backend
const COPY_NAME = /srssui5_srs_(?:jobs_)?\d{8}/
/** La prueba de `localCopy()` usa nombres inventados (2099, 2098). */
const OWN_TESTS = ['local-copy.spec.ts', 'local-copy.boundary.spec.ts']

function tsFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) return tsFiles(path)
    return name.endsWith('.ts') && !OWN_TESTS.includes(name) ? [path] : []
  })
}

const read = (path: string) => readFileSync(path, 'utf8')
const files = [...tsFiles(SRC), ...(existsSync(E2E) ? tsFiles(E2E) : [])]
const integration = files.filter((f) => f.endsWith('-integration.spec.ts'))
const names = (list: string[]) => list.map((f) => relative(join(SRC, '..', '..'), f))

describe('las pruebas usan la base local actual', () => {
  it('ningún archivo nombra una copia con fecha', () => {
    expect(names(files.filter((f) => COPY_NAME.test(read(f))))).toEqual([])
  })

  it('toda prueba de integración toma la base con localCopy()', () => {
    expect(integration.length).toBeGreaterThan(0)
    expect(names(integration.filter((f) => !/^(?:const \{[^}]+\} = )?localCopy\(\)$/m.test(read(f))))).toEqual([])
  })

  it('ninguna prueba de integración se saltea ni decide la base por su cuenta', () => {
    expect(names(integration.filter((f) => /describe\.skip|\bit\.skip|SKIPPED|process\.env\.(?:JOBS_)?DB_/.test(read(f))))).toEqual([])
  })

  it('ninguna marca de «lo creado después» arranca en 0: si el beforeAll se corta, la limpieza borraría lo que ya estaba', () => {
    expect(names(files.filter((f) => /^\s*let (?:max|pending)\w*(?:: number)? = 0\b/m.test(read(f))))).toEqual([])
  })

  it('todo e2e que usa la copia comprueba antes el destino', () => {
    const users = files.filter((f) => f.startsWith(E2E) && /from '\.\/local-db'/.test(read(f)))
    expect(names(users.filter((f) => !/^requireLocalDb\(\)$/m.test(read(f))))).toEqual([])
  })
})
