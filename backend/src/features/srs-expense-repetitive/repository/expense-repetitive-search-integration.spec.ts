/**
 * Recurring Expenses: el buscador busca por descripción, compañía y categoría (plans/plan-wo-not-invoiced-y-bug-buscador-recurring,
 * parte B; pedido de Juan del 09/12: «el search no filtra»). Corre contra la copia local de PROD del 04/12/2026
 * (`srssui5_srs_20261204` en 127.0.0.1:3307), solo lectura. Se salta solo, con aviso, si la base no es esa copia.
 */
import 'dotenv/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'

import { dataSourceOptions } from 'src/typeorm.config'
import { ExpenseRepetitive } from '../entity/expense-repetitive.entity'
import { ExpenseRepetitiveRepository } from './expense-repetitive.repository'

const LOCAL_COPY = 'srssui5_srs_20261204'
const ready = process.env.DB_DATABASE === LOCAL_COPY && process.env.DB_PORT === '3307'
if (!ready) {
  console.warn(`SKIPPED expense-repetitive-search-integration.spec.ts: la base no es la copia local ${LOCAL_COPY} en 127.0.0.1:3307.`)
}
const describeIf = ready ? describe : describe.skip

/** Fixtures de la copia del 04/12 (Auto Wax = 79): las dos reglas activas. */
const AUTO_WAX = 79
const GC_INSTALLATIONS = 188
const RULE_CHEMICAL = 13 // «Expenses October 2026» · Auto Wax USA · Chemical
const RULE_SOFTWARE = 11 // «Expenses October 2026» · Romaol · Software

describeIf('Recurring Expenses — el buscador (copia local, solo lectura)', () => {
  let moduleRef: TestingModule
  let repo: ExpenseRepetitiveRepository

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      imports: [TypeOrmModule.forRoot(dataSourceOptions), TypeOrmModule.forFeature([ExpenseRepetitive])],
      providers: [ExpenseRepetitiveRepository],
    }).compile()
    repo = moduleRef.get(ExpenseRepetitiveRepository)
  })

  afterAll(async () => {
    await moduleRef?.close()
  })

  const ids = async (term: string, idDealerProvider = AUTO_WAX) => {
    const res = await repo.listActive({ idDealerProvider, term, page: 0, pageSize: 25 })
    return { ids: res.rows.map((r) => r.rule.id), total: res.total }
  }

  it('por categoría: «chemical» trae solo esa regla, y la cuenta es la misma', async () => {
    expect(await ids('chemical')).toEqual({ ids: [RULE_CHEMICAL], total: 1 })
  })

  it('por compañía: «romaol» trae solo esa regla', async () => {
    expect(await ids('romaol')).toEqual({ ids: [RULE_SOFTWARE], total: 1 })
  })

  it('por compañía, con parte del nombre y mayúsculas: «AUTO WAX»', async () => {
    expect(await ids('AUTO WAX')).toEqual({ ids: [RULE_CHEMICAL], total: 1 })
  })

  it('por descripción, como antes: «october» trae las dos', async () => {
    expect(await ids('october')).toEqual({ ids: [RULE_CHEMICAL, RULE_SOFTWARE], total: 2 })
  })

  it('sin coincidencias: ninguna, y la cuenta en 0', async () => {
    expect(await ids('zzz-no-existe')).toEqual({ ids: [], total: 0 })
  })

  it('no cruza empresas: otra empresa no ve las reglas de Auto Wax por su categoría', async () => {
    const res = await ids('chemical', GC_INSTALLATIONS)
    expect(res.ids).not.toContain(RULE_CHEMICAL)
    expect(res.ids).not.toContain(RULE_SOFTWARE)
  })

  it('los nombres de compañía y categoría siguen viniendo en cada fila', async () => {
    const res = await repo.listActive({ idDealerProvider: AUTO_WAX, term: 'software', page: 0, pageSize: 25 })
    expect(res.rows).toHaveLength(1)
    expect(res.rows[0].companyName).toBe('Romaol')
    expect(res.rows[0].categoryName).toBe('Software')
  })
})
