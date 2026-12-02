import { readFileSync } from 'fs'
import { join } from 'path'
import { ArgumentMetadata, BadRequestException, ValidationPipe } from '@nestjs/common'

import { OpenInvoicesQueryDto, ReconciliationListQueryDto } from './dto/reconciliation.dto'

/**
 * Contrato del filtro de Reconciliations (plans/plan-reconciliations-v0, T11.1). El `ValidationPipe` global descarta en
 * silencio un campo que no esté en el DTO: si la pantalla mandara un filtro con otro nombre, las tarjetas sumarían otra
 * cosa que la lista. Los casos son los que arma la pantalla (`shared/reconciliation-filter-contract.json`, que
 * también corre `frontend/lib/srs-reconciliations-api.test.ts`): acá cada uno pasa por el pipe real y **ninguna clave
 * se pierde**.
 */
// En `shared/`: llega a los dos builds de Docker (contexto `shared` del compose), así la prueba nunca se saltea.
const file = join(__dirname, '../../../../shared/reconciliation-filter-contract.json')

type Case = { name: string; request: Record<string, unknown>; query: string }
const pipe = new ValidationPipe({ transform: true, whitelist: true, stopAtFirstError: false })
const run = (value: unknown, metatype: unknown) =>
  pipe.transform(value, { type: 'query', metatype, data: undefined } as ArgumentMetadata) as Promise<Record<string, unknown>>

describe('Reconciliations — contrato del filtro contra el ValidationPipe real', () => {
  const cases: Case[] = (JSON.parse(readFileSync(file, 'utf8')) as { cases: Case[] }).cases

  for (const c of cases) {
    it(`${c.name}: como query, ninguna clave se descarta`, async () => {
      const query = Object.fromEntries(new URLSearchParams(c.query).entries())
      const out = await run(query, ReconciliationListQueryDto)
      for (const [key, value] of Object.entries(c.request)) {
        expect({ key, value: out[key] }).toEqual({ key, value })
      }
    })
  }

  it('rechaza un Status fuera de la lista, una fecha que no existe y SQL en lugar de un número', async () => {
    await expect(run({ idDealer: '1', status: '2' }, ReconciliationListQueryDto)).rejects.toBeDefined()
    await expect(run({ idDealer: '1', dateFrom: '2026-02-30' }, ReconciliationListQueryDto)).rejects.toBeDefined()
    await expect(run({ idDealer: '1', amount: "1' OR 1=1" }, ReconciliationListQueryDto)).rejects.toBeDefined()
  })

  it('«Open invoices»: el filtro de varias WO llega como lista, sin comillas ni #', async () => {
    const out = await run({ idDealer: '664', wos: 'AWX1, "AWX2"\n#AWX3', q: ' ST75 ' }, OpenInvoicesQueryDto)
    expect(out.wos).toEqual(['AWX1', 'AWX2', 'AWX3'])
    expect(out.q).toBe('ST75')
  })

  it('«Open invoices», includeZero (plan ocultar-invoices-en-cero): sin el parámetro pasa; 1 / 0; la clave repetida da 400', async () => {
    // Sin el parámetro: es el pedido de la primera carga, no puede dar 400. El servicio lo toma como `false`.
    const none = await run({ idDealer: '664' }, OpenInvoicesQueryDto)
    expect(none.includeZero).toBeUndefined()
    expect((await run({ idDealer: '664', includeZero: '1' }, OpenInvoicesQueryDto)).includeZero).toBe(true)
    expect((await run({ idDealer: '664', includeZero: 'true' }, OpenInvoicesQueryDto)).includeZero).toBe(true)
    expect((await run({ idDealer: '664', includeZero: '0' }, OpenInvoicesQueryDto)).includeZero).toBe(false)
    // `includeZero=1&includeZero=1`: Express manda un arreglo; tiene que ser 400 (BadRequest), no un 500 del helper.
    const err = await run({ idDealer: '664', includeZero: ['1', '1'] }, OpenInvoicesQueryDto).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(BadRequestException)
  })
})
