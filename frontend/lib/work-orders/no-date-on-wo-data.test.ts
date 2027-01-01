import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * Horarios de Work Orders (plans/plan-migracion-wo-v0, D25; plans/plan-wo-v0-e1-lista §8 y C7): ninguna hora de una WO
 * se muestra corrida. Las fechas viajan como el texto de la base y se les da formato **desde el texto**
 * (`lib/format-db-datetime.ts`); pasarlas por `Date` las corre según la zona del navegador. Esta prueba falla si un
 * archivo de Work Orders arma un `Date` o lee el reloj del navegador («hoy» y «ahora» son de Nueva York y los calcula el
 * servidor).
 */

const ROOT = path.join(__dirname, '..', '..')
const DIRS = ['components/work-orders', 'lib/work-orders']
const FILES = ['lib/srs-work-orders-api.ts', 'hooks/use-work-orders.ts', 'lib/format-db-datetime.ts']
const FORBIDDEN = [/\bnew Date\s*\(/, /\bDate\.parse\s*\(/, /\bDate\.now\s*\(/, /\btoLocale(Date|Time)?String\s*\(/]

function sources(): string[] {
  const out: string[] = [...FILES]
  for (const dir of DIRS) {
    for (const name of fs.readdirSync(path.join(ROOT, dir))) {
      if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(`${dir}/${name}`)
    }
  }
  return out
}

/** El código sin comentarios (un comentario puede nombrar `Date`). */
const code = (file: string) =>
  fs
    .readFileSync(path.join(ROOT, file), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '')

describe('Work Orders: las fechas salen del texto, sin `Date`', () => {
  it('hay archivos que mirar', () => {
    expect(sources().length).toBeGreaterThan(8)
  })

  it('ningún archivo de Work Orders arma un `Date` ni lee el reloj del navegador', () => {
    const offenders = sources().filter((file) => FORBIDDEN.some((re) => re.test(code(file))))
    expect(offenders).toEqual([])
  })
})
