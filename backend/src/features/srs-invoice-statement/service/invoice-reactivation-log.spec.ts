import type { InvoiceDifference } from '../dto/invoice-reactivation.dto'
import { InvoiceReactivatedLog, reactivatedLogJson } from './invoice-reactivation-log'

/** El detalle de «Invoice reactivated» en el log (plans/plan-reactivar-invoice). */

const row = (item: string, change: InvoiceDifference['change'] = 'PRICE'): InvoiceDifference => ({
  item, change, before: '$60.00', now: '$65.00', edited: { at: '2026-12-27 11:28:07', by: 'Yarelis' },
})
const TOTAL = row('HGO4362', 'TOTAL')
const read = (json: string | null) => JSON.parse(JSON.parse(json!) as string) as InvoiceReactivatedLog

it('sin cambios: nada', () => expect(reactivatedLogJson([])).toBeNull())

it('guarda las filas del cuadro; para legacy es un texto, no un objeto que dibujar', () => {
  const json = reactivatedLogJson([row('HG025549 · Full Detail'), TOTAL])
  expect(typeof JSON.parse(json!)).toBe('string')
  expect(read(json)).toEqual({ kind: 'invoice_reactivated', differences: [row('HG025549 · Full Detail'), TOTAL], more: 0 })
})

it('un emoji en una línea escrita a mano: solo ASCII, y se lee igual', () => {
  const json = reactivatedLogJson([row('Lavado 🚗 ñ'), TOTAL])!
  expect(json).toMatch(/^[\x20-\x7e]+$/)
  expect(read(json).differences[0].item).toBe('Lavado 🚗 ñ')
})

it('no entra: saca filas del final, deja el total y dice cuántas faltan', () => {
  const many = Array.from({ length: 1000 }, (_, i) => row(`WO${i} · Full Detail`))
  const json = reactivatedLogJson([...many, TOTAL])!
  expect(json.length).toBeLessThanOrEqual(60_000)
  const log = read(json)
  expect(log.differences.at(-1)).toEqual(TOTAL)
  expect(log.differences[0]).toEqual(many[0])
  expect(log.differences.length + log.more).toBe(1001)
  expect(log.differences.length).toBeGreaterThan(150)
})
