import { LOG_JSON_MAX_BYTES, LogChangeService, splitBillingLog } from './log-change.service'

/** El log de un cheque partido en piezas que entran en `LOG_CHANGE.desc_json` (plans/plan-reconciliations-v0, D7). */
describe('splitBillingLog', () => {
  const row = (i: number) => ({ op: 'remove', id: 100000 + i, idStatement: null, idStatementInvRel: 3000000 + i, invoiceId: 600000 + i, nroBilled: 1 })

  it('si entra en una, una sola y sin part', () => {
    const parts = splitBillingLog({ action: 'delete', items: [row(1)] })
    expect(parts).toHaveLength(1)
    expect(JSON.parse(parts[0])).toEqual({ action: 'delete', items: [row(1)] })
  })

  it('9.982 filas (el cheque 22341): cada parte entra y juntas dan todas, en orden', () => {
    const items = Array.from({ length: 9982 }, (_, i) => row(i))
    const parts = splitBillingLog({ action: 'delete', before: { checkNumber: '15' }, items })
    expect(parts.length).toBeGreaterThan(1)
    for (const [i, p] of parts.entries()) {
      expect(Buffer.byteLength(p, 'utf8')).toBeLessThanOrEqual(LOG_JSON_MAX_BYTES)
      const json = JSON.parse(p)
      expect(json).toMatchObject({ action: 'delete', before: { checkNumber: '15' }, part: i + 1, parts: parts.length })
    }
    expect(parts.flatMap((p) => JSON.parse(p).items)).toEqual(items)
  })

  it('con acentos, cuenta bytes y no caracteres', () => {
    const items = Array.from({ length: 3000 }, (_, i) => ({ note: `conciliación ñandú ${i}` }))
    for (const p of splitBillingLog({ action: 'x', items })) expect(Buffer.byteLength(p, 'utf8')).toBeLessThanOrEqual(LOG_JSON_MAX_BYTES)
  })

  it('logBilling graba una fila por parte, con id_billing, el autor, «(part i of n)» y origen pro', async () => {
    const repo = { create: jest.fn((x) => x), save: jest.fn(async (x) => x) }
    const service = new LogChangeService(repo as any)
    const create = jest.spyOn(service, 'create').mockImplementation(async (x: any) => x)
    const n = await service.logBilling(7, 76, 'Check deleted', { action: 'delete', items: Array.from({ length: 9982 }, (_, i) => row(i)) })
    expect(n).toBe(create.mock.calls.length)
    expect(create.mock.calls[0][0]).toMatchObject({ idBilling: 7, idAutor: 76, descCambio: `Check deleted (part 1 of ${n})`, origen: 'pro' })
  })
})
