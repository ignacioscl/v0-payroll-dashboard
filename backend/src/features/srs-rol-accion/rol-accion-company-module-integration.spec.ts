/**
 * Which permissions Roles shows according to the company checks (plans/plan-closing-check-por-reporte, migration 048),
 * against the local copy (127.0.0.1:3307). Read only. Without migration 048 it is skipped, with a warning.
 *
 * - Every `ROL_ACCION.company_module` is a key of `COMPANY_MODULE_COLUMN`: a key nobody knows would hide its permission
 *   from every company.
 * - Each combination of checks shows exactly its permissions, also with none (no `IN ()`).
 * - The rest of the list is the one of the rule of always (`is_all_companies` and ROL_ACCION_COMPANY), for Auto Wax, GC
 *   Installations and MOOI.
 */
import 'dotenv/config'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { COMPANY_MODULE_COLUMN } from '../srs-contratista/service/contratista.service'
import { RolAccionService } from './service/rol-accion.service'
import { SrsRolAccionModule } from './srs-rol-accion.module'

const local = process.env.DB_PORT === '3307' && ['127.0.0.1', 'localhost'].includes(process.env.DB_HOST ?? '')
if (!local) console.warn('SKIPPED rol-accion-company-module-integration.spec.ts: the database is not the local copy')
const describeIf = local ? describe : describe.skip

const COMPANIES = [79, 188, 749] // Auto Wax, GC Installations, MOOI
const CLOSING: Record<string, number> = { monthlyClosing: 151, tintClosing: 152, openInvoices: 153 }

describeIf('Permissions by company check — against the local copy', () => {
  let moduleRef: TestingModule
  let db: DataSource
  let acciones: RolAccionService
  let migrated = false

  const list = async (idCompanyFilter: number, enabledModules: string[], tipo = 1) =>
    (
      await acciones.listForRoleContext({ tipo, idCompanyFilter, appValet: false, moduloTV: false, enabledModules })
    ).map((a) => Number(a.id))
  const closingOf = (ids: number[]) => ids.filter((id) => Object.values(CLOSING).includes(id)).sort()

  beforeAll(async () => {
    initializeTransactionalContext()
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
        TypeOrmModule.forRootAsync({
          useFactory: () => dataSourceOptions,
          dataSourceFactory: async (options) => addTransactionalDataSource(new DataSource(options ?? dataSourceOptions)),
        }),
        SrsRolAccionModule,
      ],
    }).compile()
    db = moduleRef.get(DataSource)
    acciones = moduleRef.get(RolAccionService)
    const cols: unknown[] = await db.query("SHOW COLUMNS FROM ROL_ACCION LIKE 'company_module'")
    migrated = cols.length === 1
    if (!migrated) console.warn('SKIPPED rol-accion-company-module-integration.spec.ts: migration 048 is missing')
  }, 60000)

  afterAll(async () => {
    await moduleRef?.close()
  })

  it('every company_module of ROL_ACCION is a known module', async () => {
    if (!migrated) return
    const rows: { m: string }[] = await db.query('SELECT DISTINCT company_module AS m FROM ROL_ACCION WHERE company_module IS NOT NULL')
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.map((r) => r.m).filter((m) => !Object.keys(COMPANY_MODULE_COLUMN).includes(m))).toEqual([])
  })

  const keys = Object.keys(CLOSING)
  const combinations = Array.from({ length: 2 ** keys.length }, (_, n) => keys.filter((_k, i) => n & (1 << i)))

  it.each(combinations.map((on) => [on.join(' + ') || 'none', on] as const))('%s: shows exactly those', async (_name, on) => {
    if (!migrated) return
    for (const company of COMPANIES) {
      expect(closingOf(await list(company, ['expenses', ...on]))).toEqual(on.map((k) => CLOSING[k]).sort())
      if (!on.length) expect(closingOf(await list(company, []))).toEqual([])
      // They are internal permissions: an external role never gets them.
      expect(closingOf(await list(company, [...on], 2))).toEqual([])
    }
  })

  it('the rest of the list is the one of the rule of always', async () => {
    if (!migrated) return
    for (const company of COMPANIES) {
      const rows: { id: number }[] = await db.query(
        `SELECT ra.id FROM ROL_ACCION ra
          WHERE ra.company_module IS NULL AND (ra.tipo = 1 OR ra.tipo IS NULL) AND ra.is_app_main = 1
            AND ((ra.is_all_companies = 1 OR (ra.is_all_companies = 0 AND EXISTS (SELECT 1 FROM ROL_ACCION_COMPANY c
                    WHERE c.id_rol_accion = ra.id AND c.id_rol_company = ? AND c.type_include = 1)))
              OR NOT (ra.is_all_companies = 0 AND NOT EXISTS (SELECT 1 FROM ROL_ACCION_COMPANY c
                    WHERE c.id_rol_accion = ra.id AND c.id_rol_company = ? AND c.type_include = 0)))
            AND ra.id NOT IN (SELECT c.id_rol_accion FROM ROL_ACCION_COMPANY c WHERE c.id_rol_company = ? AND c.type_include = 3)
          ORDER BY ra.posicion, ra.id`,
        [company, company, company],
      )
      expect(rows.length).toBeGreaterThan(0)
      for (const on of [[], keys]) {
        const shown = (await list(company, on)).filter((id) => !Object.values(CLOSING).includes(id))
        expect(shown).toEqual(rows.map((r) => Number(r.id)))
      }
    }
  })

  it('findIdsWithModuleOff: only the ones whose check is off', async () => {
    if (!migrated) return
    expect((await acciones.findIdsWithModuleOff([1, 151, 152, 153], ['monthlyClosing'])).sort()).toEqual([152, 153])
    expect(await acciones.findIdsWithModuleOff([1], [])).toEqual([])
    expect(await acciones.findIdsWithModuleOff([], [])).toEqual([])
  })
})
