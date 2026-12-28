/**
 * Un permiso por reporte (tema 10 de plans/plan-reunion-juan-18-11) contra la copia local, con el permiso de verdad (`SrsPermissionRepository` contra ROL_ACCION_REL) y el módulo de verdad
 * (los tres checks de `CONTRATISTA`). Necesita las migrations 033 y 048 y el usuario NO admin del e2e (`e2e.reports`, de
 * `plans/plan-reunion-juan-18-11/usuario-e2e-reportes.php`). Si algo de eso falta, falla.
 *
 * Le saca a su rol los seis permisos de reportes, le da solo Monthly Closing (151) y al final lo deja como estaba.
 * Ninguna consulta llega a los datos del reporte: el mes inválido corta con 400 después del permiso y del módulo.
 */
import 'dotenv/config'
import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { SrsContext } from './srs-auth-context.service'
import { ROL_ACCION_REPORT_MONTHLY_CLOSING } from './srs-permission.repository'
import { SrsMonthlyClosingModule } from '../monthly-closing/monthly-closing.module'
import { MonthlyClosingService } from '../monthly-closing/service/monthly-closing.service'
import { BillingKpiService } from '../billing/service/billing-kpi.service'
import { OpenInvoicesService } from '../billing/service/open-invoices.service'
import { localCopy } from 'src/testing/local-copy'

localCopy()

const AUTO_WAX = 79 // con los tres checks de cierre
const E2E_LOGIN = 'e2e.reports'
const REPORT_IDS = [148, 149, 150, 151, 152, 153]
const KPI = { fechaDesde: '2026-10-01', fechaHasta: '2026-10-31', idDealer: '76' } as never

describe('Un permiso por reporte — contra la copia local', () => {
  let moduleRef: TestingModule
  let srs: DataSource
  let closing: MonthlyClosingService
  let billing: BillingKpiService
  let openInvoices: OpenInvoicesService
  let user: { id: number; rol: number } | null = null
  /** Las filas que tenía el rol; `null` hasta leerlas: sin respaldo la limpieza no toca nada. */
  let before: { id: number; action: number }[] | null = null

  const ctxOf = (idUsuario: number, idRol: number, idDealerProvider: number): SrsContext => ({
    idUsuario,
    idUsuarioRolrel: null,
    idRol,
    idDealerProvider,
    isUserDealer: false,
    isActive: true,
  })
  const badMonth = (scope: 'all' | 'tint') => ({ month: 'bad', idDealer: '76', scope }) as never
  const openInvoicesQuery = { asOf: '2026-09-27', idDealer: '76' } as never

  beforeAll(async () => {
    initializeTransactionalContext()
    moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
        TypeOrmModule.forRootAsync({
          useFactory: () => dataSourceOptions,
          dataSourceFactory: async (options) => addTransactionalDataSource(new DataSource(options ?? dataSourceOptions)),
        }),
        TypeOrmModule.forRootAsync({ name: SRS_CONNECTION, useFactory: () => srsDataSourceOptions }),
        SrsMonthlyClosingModule,
      ],
    }).compile()
    srs = moduleRef.get(`${SRS_CONNECTION}DataSource`) as DataSource
    closing = moduleRef.get(MonthlyClosingService)
    billing = moduleRef.get(BillingKpiService, { strict: false })
    openInvoices = moduleRef.get(OpenInvoicesService, { strict: false })

    const migrated: { n: number }[] = await srs.query('SELECT COUNT(*) AS n FROM ROL_ACCION WHERE id BETWEEN 148 AND 153')
    const rows: { id: number; rol: number }[] = await srs.query(
      `SELECT u.id_usuario AS id, urr.id_rol AS rol FROM usuarios u
         JOIN USUARIO_ROL_REL urr ON urr.id_usuario = u.id_usuario
        WHERE u.login = ? AND u.id_contratista_owner = ? AND urr.id_rol NOT IN (1, 2)`,
      [E2E_LOGIN, AUTO_WAX],
    )
    if (Number(migrated[0]?.n) !== 6) throw new Error('A la copia local le faltan los permisos 148 a 153: corré la migration 033')
    if (rows.length !== 1) {
      throw new Error(`Falta el usuario ${E2E_LOGIN} en la copia local: crealo con plans/plan-reunion-juan-18-11/usuario-e2e-reportes.php`)
    }
    user = { id: Number(rows[0].id), rol: Number(rows[0].rol) }
    const had: { id: unknown; action: unknown }[] = await srs.query(
      `SELECT id, id_rol_accion AS action FROM ROL_ACCION_REL WHERE id_rol = ? AND id_rol_accion IN (${REPORT_IDS.join(',')})`,
      [user!.rol],
    )
    before = had.map((r) => ({ id: Number(r.id), action: Number(r.action) }))
    await srs.query(`DELETE FROM ROL_ACCION_REL WHERE id_rol = ? AND id_rol_accion IN (${REPORT_IDS.join(',')})`, [user!.rol])
  }, 60000)

  afterAll(async () => {
    if (user && before) {
      await srs.query(`DELETE FROM ROL_ACCION_REL WHERE id_rol = ? AND id_rol_accion IN (${REPORT_IDS.join(',')})`, [user!.rol])
      for (const r of before) {
        await srs.query('INSERT INTO ROL_ACCION_REL (id, id_rol, id_rol_accion) VALUES (?, ?, ?)', [r.id, user.rol, r.action])
      }
    }
    await moduleRef?.close()
  })

  it('sin ninguno de los seis: 403 en Business KPIs, Income by Dealer, los dos cierres y Open Invoices', async () => {
    const me = ctxOf(user!.id, user!.rol, AUTO_WAX)
    await expect(billing.getBillingKpis(me, KPI)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(billing.getIncomeByDealer(me, KPI)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(closing.getSummary(me, badMonth('all'))).rejects.toBeInstanceOf(ForbiddenException)
    await expect(closing.getSummary(me, badMonth('tint'))).rejects.toBeInstanceOf(ForbiddenException)
    await expect(openInvoices.getReport(me, openInvoicesQuery)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('con solo Monthly Closing (151): pasa Monthly Closing y nada más', async () => {
    await srs.query('INSERT INTO ROL_ACCION_REL (id_rol, id_rol_accion) VALUES (?, ?)', [
      user!.rol,
      ROL_ACCION_REPORT_MONTHLY_CLOSING,
    ])
    const me = ctxOf(user!.id, user!.rol, AUTO_WAX)
    await expect(closing.getSummary(me, badMonth('all'))).rejects.toBeInstanceOf(BadRequestException)
    await expect(closing.getSummary(me, badMonth('tint'))).rejects.toBeInstanceOf(ForbiddenException)
    await expect(openInvoices.getReport(me, openInvoicesQuery)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(billing.getBillingKpis(me, KPI)).rejects.toBeInstanceOf(ForbiddenException)
  })

  it('el admin pasa el permiso pero no el módulo: Auto Wax entra, una empresa sin los checks no', async () => {
    const autoWaxAdmin = ctxOf(76, 2, AUTO_WAX)
    const [off]: { id: unknown }[] = await srs.query(
      `SELECT id FROM CONTRATISTA WHERE estado = 1 AND has_monthly_closing = 0 AND has_tint_closing = 0 AND has_open_invoices = 0
          AND EXISTS (SELECT 1 FROM DEALER_REL dr WHERE dr.id_dealer_provider = CONTRATISTA.id) ORDER BY id LIMIT 1`,
    )
    if (!off) throw new Error('Ninguna empresa de la copia tiene los tres checks apagados: esta prueba necesita una')
    const offAdmin = ctxOf(1, 2, Number(off.id))
    await expect(closing.getSummary(autoWaxAdmin, badMonth('all'))).rejects.toBeInstanceOf(BadRequestException)
    await expect(closing.getSummary(autoWaxAdmin, badMonth('tint'))).rejects.toBeInstanceOf(BadRequestException)
    await expect(openInvoices.assertAccess(autoWaxAdmin)).resolves.toBeUndefined()
    await expect(closing.getSummary(offAdmin, badMonth('all'))).rejects.toBeInstanceOf(ForbiddenException)
    await expect(closing.getSummary(offAdmin, badMonth('tint'))).rejects.toBeInstanceOf(ForbiddenException)
    await expect(openInvoices.assertAccess(offAdmin)).rejects.toBeInstanceOf(ForbiddenException)
  })
})
