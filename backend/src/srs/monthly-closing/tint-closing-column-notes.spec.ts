import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { TINT_CLOSING_COLUMN_NOTES_IN_ORDER } from './tint-closing-column-notes'
import { MONTHLY_CLOSING_PAY_PERIOD_RULE } from './monthly-closing-pay-period-rule'

/**
 * P9 of plans/plan-reporte-tint: the cartel of the screen (frontend en.ts `reportRules.tintClosing.itemN`)
 * and the notes on the Excel headers say the same, word by word. The catalog is read as text because the
 * frontend is another package.
 */
const enPath = join(__dirname, '../../../../frontend/lib/i18n/messages/en.ts')
// Dentro de la imagen de Docker del back no está el front: el control corre en el gate local (npm run gate).
const frontPresent = existsSync(enPath)
if (!frontPresent) console.warn('SKIPPED tint-closing-column-notes.spec.ts: el front no está (build de Docker del back)')

function cartelItems(): string[] {
  const source = readFileSync(enPath, 'utf8')
  const start = source.indexOf('tintClosing: {')
  expect(start).toBeGreaterThan(-1)
  const block = source.slice(start, source.indexOf('\n    },', start))
  const items: string[] = []
  const re = /item(\d+):\s*(['"])((?:\\.|(?!\2)[^\\])*)\2/g
  for (let m = re.exec(block); m; m = re.exec(block)) {
    items[Number(m[1]) - 1] = m[3].replace(/\\(.)/g, '$1')
  }
  return items
}

;(frontPresent ? describe : describe.skip)('Window Tint Closing: cartel = notes of the Excel', () => {
  it('has one cartel item per column, with the same text', () => {
    const items = cartelItems()
    expect(items.slice(0, TINT_CLOSING_COLUMN_NOTES_IN_ORDER.length)).toEqual([...TINT_CLOSING_COLUMN_NOTES_IN_ORDER])
    // plans/plan-monthly-closing-quincena §2.1.5: the last item is the «By pay period» rule (= Report Info).
    expect(items.slice(TINT_CLOSING_COLUMN_NOTES_IN_ORDER.length)).toEqual([MONTHLY_CLOSING_PAY_PERIOD_RULE])
  })
})
