import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { MONTHLY_CLOSING_BY_SERVICE_RULE } from './monthly-closing-by-service-rule'

/**
 * Regla `report-rules-notice` (plans/plan-wtc-by-service-tinteros §5.5, T5): la línea del cartel de Monthly Closing
 * (frontend en.ts `reportRules.monthlyClosing.item4`) y la fila «By service» de Report Info del Excel dicen lo mismo,
 * palabra por palabra. El catálogo se lee como texto porque el front es otro paquete.
 */
const enPath = join(__dirname, '../../../../frontend/lib/i18n/messages/en.ts')
// Dentro de la imagen de Docker del back no está el front: el control corre en el gate local (npm run gate).
const frontPresent = existsSync(enPath)
if (!frontPresent) console.warn('SKIPPED monthly-closing-by-service-rule.spec.ts: el front no está (build de Docker del back)')

function cartelItem4(): string | undefined {
  const source = readFileSync(enPath, 'utf8')
  const rules = source.indexOf('reportRules: {')
  expect(rules).toBeGreaterThan(-1)
  const start = source.indexOf('monthlyClosing: {', rules)
  expect(start).toBeGreaterThan(-1)
  const block = source.slice(start, source.indexOf('\n    },', start))
  const m = /item4:\s*(['"])((?:\\.|(?!\1)[^\\])*)\1/.exec(block)
  return m?.[2].replace(/\\(.)/g, '$1')
}

;(frontPresent ? describe : describe.skip)('Monthly Closing: cartel item4 = Report Info «By service»', () => {
  it('dicen lo mismo', () => {
    expect(cartelItem4()).toBe(MONTHLY_CLOSING_BY_SERVICE_RULE)
  })
})
