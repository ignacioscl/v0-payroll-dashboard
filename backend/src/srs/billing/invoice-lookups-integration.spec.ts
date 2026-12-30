/**
 * Los combos de Invoices (departamentos, servicios y distritos) contra la copia local: cada respuesta se compara con un SQL
 * escrito acá, que es el de antes de separar la puerta del núcleo (plans/plan-wo-v0-e0-preparacion, T5 y D6). Work Orders
 * llama al mismo núcleo con su puerta: esta prueba es la que dice que Invoices, WO to be Billed y Reconciliations siguen
 * recibiendo lo mismo. Solo lee.
 */
import 'dotenv/config'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { localCopy } from 'src/testing/local-copy'
import { SrsContext } from '../auth/srs-auth-context.service'
import { SrsBillingModule } from './srs-billing.module'
import { InvoiceService } from './service/invoice.service'

localCopy()

const AUTO_WAX = 79
const LIMIT = 5000

type Option = { id: number; label: string; sublabel?: string; inactive?: boolean }

describe('Combos de Invoices — lo mismo que el SQL de antes de separar la puerta', () => {
  let moduleRef: TestingModule
  let srs: DataSource
  let service: InvoiceService
  let ctx: SrsContext
  let dealers: number[]
  let departments: number[]

  const marks = (ids: number[]) => ids.map(() => '?').join(',')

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
        SrsBillingModule,
      ],
    }).compile()
    srs = moduleRef.get(`${SRS_CONNECTION}DataSource`) as DataSource
    service = moduleRef.get(InvoiceService, { strict: false })

    const admins: { id: unknown }[] = await srs.query(
      `SELECT u.id_usuario AS id FROM usuarios u
         JOIN USUARIO_ROL_REL urr ON urr.id_usuario = u.id_usuario AND urr.id_rol = 2
        WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ?
        ORDER BY u.id_usuario LIMIT 1`,
      [AUTO_WAX],
    )
    if (!admins.length) throw new Error(`La copia local no tiene un Admin Company activo de la empresa ${AUTO_WAX}`)
    ctx = { idUsuario: Number(admins[0].id), idUsuarioRolrel: null, idRol: 2, idDealerProvider: AUTO_WAX, isUserDealer: false, isActive: true }

    // Dealers con relación vigente (los pide «Show deleted services») y con algún servicio dado de baja.
    const rows: { id: unknown }[] = await srs.query(
      `SELECT dr.id_dealer_customer AS id
         FROM DEALER_REL dr
        WHERE dr.id_dealer_provider = ? AND dr.fecha_end IS NULL AND dr.estado = 1
          AND EXISTS (SELECT 1 FROM DEPARTMENT d JOIN INVOICE_SERVICE s ON s.id_department = d.id
                       WHERE d.id_dealer = dr.id_dealer_customer AND d.id_dealer_provider = dr.id_dealer_provider AND s.estado <> 1)
        ORDER BY dr.id_dealer_customer LIMIT 6`,
      [AUTO_WAX],
    )
    dealers = rows.map((r) => Number(r.id))
    if (dealers.length < 2) throw new Error(`La copia local no tiene dealers de la empresa ${AUTO_WAX} con servicios dados de baja`)
    const deps: { id: unknown }[] = await srs.query(
      `SELECT d.id FROM DEPARTMENT d WHERE d.estado = 1 AND d.id_dealer_provider = ? AND d.id_dealer IN (${marks(dealers)}) ORDER BY d.id LIMIT 3`,
      [AUTO_WAX, ...dealers],
    )
    departments = deps.map((r) => Number(r.id))
    if (!departments.length) throw new Error('Los dealers elegidos no tienen departamentos activos')
  }, 60000)

  afterAll(async () => {
    await moduleRef?.close()
  })

  it('departamentos', async () => {
    const expected: Option[] = (
      await srs.query(
        `SELECT d.id, d.nombre AS label, c.razon_social AS sublabel
           FROM DEPARTMENT d
          INNER JOIN CONTRATISTA c ON c.id = d.id_dealer
          WHERE d.estado = 1 AND d.id_dealer_provider = ? AND c.id IN (${marks(dealers)})
          ORDER BY c.razon_social, d.nombre
          LIMIT ${LIMIT + 1}`,
        [AUTO_WAX, ...dealers],
      )
    ).map((r: any) => ({ id: Number(r.id), label: String(r.label ?? ''), sublabel: r.sublabel ? String(r.sublabel) : undefined }))
    expect(expected.length).toBeGreaterThan(0)

    const got = await service.lookupDepartments(ctx, { idDealer: dealers.join(',') })
    expect(got).toEqual({ results: expected, truncated: false })
  })

  it('servicios: activos, por departamento, con búsqueda y con los dados de baja', async () => {
    const sqlOf = (where: string, extra: string) =>
      `SELECT ins.id, ins.nombre AS label, ins.estado AS estado, CONCAT(c.razon_social, ' · ', d.nombre) AS sublabel
         FROM INVOICE_SERVICE ins
        INNER JOIN DEPARTMENT d ON d.id = ins.id_department
        INNER JOIN CONTRATISTA c ON c.id = d.id_dealer
        WHERE ${where} AND d.id_dealer_provider = ? AND c.id IN (${marks(dealers)}) ${extra}
        ORDER BY c.razon_social, d.nombre, ins.nombre
        LIMIT ${LIMIT + 1}`
    const map = (rows: any[], withInactive: boolean): Option[] =>
      rows.map((r) => ({
        id: Number(r.id),
        label: String(r.label ?? ''),
        sublabel: r.sublabel ? String(r.sublabel) : undefined,
        ...(withInactive && Number(r.estado) !== 1 ? { inactive: true } : {}),
      }))

    const active = map(await srs.query(sqlOf('ins.estado = 1', ''), [AUTO_WAX, ...dealers]), false)
    expect(active.length).toBeGreaterThan(0)
    expect(await service.lookupServices(ctx, { idDealer: dealers.join(',') })).toEqual({ results: active, truncated: false })

    const byDepartment = map(
      await srs.query(sqlOf('ins.estado = 1', `AND d.id IN (${departments.join(',')})`), [AUTO_WAX, ...dealers]),
      false,
    )
    expect(await service.lookupServices(ctx, { idDealer: dealers.join(','), idDepartment: departments.join(',') })).toEqual({
      results: byDepartment,
      truncated: false,
    })

    const search = active[0].label.slice(0, 3)
    const searched = map(
      await srs.query(sqlOf('ins.estado = 1', `AND ins.nombre LIKE CONCAT('%', ?, '%')`), [AUTO_WAX, ...dealers, search]),
      false,
    )
    expect(await service.lookupServices(ctx, { idDealer: dealers.join(','), search })).toEqual({ results: searched, truncated: false })

    const all = map(await srs.query(sqlOf('1 = 1', ''), [AUTO_WAX, ...dealers]), true)
    expect(all.some((o) => o.inactive)).toBe(true)
    expect(await service.lookupServices(ctx, { idDealer: dealers.join(','), includeInactive: true })).toEqual({ results: all, truncated: false })
  })

  it('distritos', async () => {
    const rows: any[] = await srs.query(
      `SELECT dp.id_dato_parametrico AS id, dp.nombre AS label, GROUP_CONCAT(DISTINCT dr.id_dealer_customer) AS dealer_ids
         FROM datos_parametricos dp
        INNER JOIN categorias_parametricas cp ON cp.id_categoria_parametrica = dp.id_categoria_parametrica AND cp.estado = 1
         LEFT JOIN DEALER_DISTRICT_REL ddr ON ddr.id_district = dp.id_dato_parametrico
         LEFT JOIN DEALER_REL dr ON dr.id = ddr.id_dealer_rel AND dr.id_dealer_provider = ? AND dr.fecha_end IS NULL
        WHERE dp.id_categoria_parametrica = 23 AND dp.estado = 1 AND (dp.id_dealer IS NULL OR dp.id_dealer = ?)
        GROUP BY dp.id_dato_parametrico, dp.nombre
        ORDER BY dp.nombre
        LIMIT ${LIMIT + 1}`,
      [AUTO_WAX, AUTO_WAX],
    )
    const expected = rows.map((r) => ({
      id: Number(r.id),
      label: String(r.label ?? ''),
      dealerIds: String(r.dealer_ids ?? '')
        .split(',')
        .map((x) => Number(x))
        .filter((n) => Number.isFinite(n) && n > 0),
    }))
    expect(expected.length).toBeGreaterThan(0)

    const got = await service.lookupDistricts(ctx, {})
    const sorted = (list: typeof expected) => list.map((o) => ({ ...o, dealerIds: [...o.dealerIds].sort((a, b) => a - b) }))
    expect({ results: sorted(got.results), truncated: got.truncated }).toEqual({ results: sorted(expected), truncated: false })
  })
})
