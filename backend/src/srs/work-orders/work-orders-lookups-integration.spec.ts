/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Los combos de Work Orders por HTTP, contra la copia local (plans/plan-wo-v0-e0-preparacion, T5 y D7). La app se arma como
 * en producción (`configureApp`) con el módulo de Work Orders y el guard global; cada pedido lleva un token firmado como
 * los de legacy. Con **el mismo Admin General**: con una empresa proveedora elegida, los datos de esa empresa; con una
 * empresa dealer o sin empresa, 403; y con un encabezado de empresa distinto del token, manda el token. Los datos se
 * comparan con un SQL escrito acá. Solo lee.
 *
 * Que el controlador esté en el módulo de la aplicación lo mira `app.module.boot-integration.spec.ts`.
 */
import 'dotenv/config'
import { INestApplication } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { JwtService } from '@nestjs/jwt'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { configureApp } from 'src/app.setup'
import { LoggerSystemModule } from 'src/commons/logs/logger.system.module'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { localCopy } from 'src/testing/local-copy'
import { InvoiceService } from '../billing/service/invoice.service'
import { SrsWorkOrdersModule } from './srs-work-orders.module'
import { WO_NO_COMPANY_MESSAGE } from './work-orders-access.service'

localCopy()

const AUTO_WAX = 79
const BASE = '/api/srs/work-orders/lookups'

type Option = { id: number; label: string; sublabel?: string; inactive?: boolean }

describe('Combos de Work Orders — por HTTP contra la copia local', () => {
  let moduleRef: TestingModule
  let app: INestApplication
  let url: string
  let srs: DataSource
  const env = process.env.NODE_ENV

  let adminGeneral: number
  let adminCompany: number
  let userWithoutPermission: number
  /** Otra empresa proveedora que el Admin General puede elegir. */
  let otherProvider: number
  /** Una empresa de tipo dealer que el Admin General puede elegir. */
  let dealerCompany: number
  /** Dealers de Auto Wax; el primero, con un nombre propio para el proveedor. */
  let dealers: number[]
  let departments: number[]

  const marks = (ids: number[]) => ids.map(() => '?').join(',')

  /** Un token como los de legacy: `{ data: { id, codigoInterno, idUsuarioRolrel } }`, HS256 con la clave compartida. */
  const tokenOf = (idUsuario: number, selection: number | null) =>
    new JwtService({}).sign(
      { data: { id: idUsuario, codigoInterno: '', idUsuarioRolrel: selection } },
      { secret: process.env.JWT_SECRET, algorithm: 'HS256' },
    )

  /** `header` es lo que el proxy de PRO manda como empresa (sale de una cookie sin firmar): no es la autoridad. */
  const get = (path: string, token: string | null, header: number | null = AUTO_WAX) =>
    fetch(`${url}${BASE}${path}`, {
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(header ? { 'x-srs-dealer-provider': String(header) } : {}),
      },
    })

  const one = async <T>(sql: string, params: unknown[], missing: string): Promise<T> => {
    const rows: T[] = await srs.query(sql, params)
    if (!rows.length) throw new Error(`La copia local no tiene ${missing}`)
    return rows[0]
  }

  const departmentsOf = async (provider: number, withDeleted: boolean): Promise<Option[]> =>
    (
      await srs.query(
        `SELECT d.id, d.nombre AS label, d.estado AS estado, GET_DEALER_NAME_BY_PROVIDER(d.id_dealer_provider, d.id_dealer) AS sublabel
           FROM DEPARTMENT d
          WHERE d.id_dealer_provider = ? AND d.id_dealer IN (${marks(dealers)}) ${withDeleted ? '' : 'AND d.estado = 1'}
          ORDER BY sublabel, d.nombre`,
        [provider, ...dealers],
      )
    ).map((r: any) => ({
      id: Number(r.id),
      label: String(r.label ?? ''),
      sublabel: r.sublabel ? String(r.sublabel) : undefined,
      ...(withDeleted && Number(r.estado) !== 1 ? { inactive: true } : {}),
    }))

  /** Con los predicados del catálogo de legacy (`InvoiceServiceDao::getWhere`): el servicio es de la empresa y tiene nombre. */
  const servicesOf = async (provider: number, opts: { withDeleted?: boolean; departments?: number[]; user?: number } = {}): Promise<Option[]> => {
    const params: unknown[] = [provider, ...dealers]
    let extra = ''
    if (!opts.withDeleted) extra += ' AND s.estado = 1'
    if (opts.departments) extra += ` AND d.id IN (${opts.departments.join(',')})`
    if (opts.user) {
      extra += ' AND EXISTS (SELECT 1 FROM USUARIO_SERVICE_REL usr WHERE usr.id_usuario = ? AND usr.id_service = s.id)'
      params.push(opts.user)
    }
    return (
      await srs.query(
        `SELECT s.id, s.nombre AS label, s.estado AS estado,
                CONCAT(GET_DEALER_NAME_BY_PROVIDER(d.id_dealer_provider, d.id_dealer), ' · ', d.nombre) AS sublabel
           FROM INVOICE_SERVICE s
           JOIN DEPARTMENT d ON d.id = s.id_department
          WHERE s.id_dealer_provider = ? AND s.nombre <> '' AND d.id_dealer IN (${marks(dealers)}) ${extra}
          ORDER BY GET_DEALER_NAME_BY_PROVIDER(d.id_dealer_provider, d.id_dealer), d.nombre, s.nombre`,
        params,
      )
    ).map((r: any) => ({
      id: Number(r.id),
      label: String(r.label ?? ''),
      sublabel: r.sublabel ? String(r.sublabel) : undefined,
      ...(opts.withDeleted && Number(r.estado) !== 1 ? { inactive: true } : {}),
    }))
  }

  const districtsOf = async (provider: number) =>
    (
      await srs.query(
        `SELECT dp.id_dato_parametrico AS id, dp.nombre AS label,
                (SELECT GROUP_CONCAT(DISTINCT dr.id_dealer_customer ORDER BY dr.id_dealer_customer)
                   FROM DEALER_DISTRICT_REL ddr
                   JOIN DEALER_REL dr ON dr.id = ddr.id_dealer_rel
                  WHERE ddr.id_district = dp.id_dato_parametrico AND dr.id_dealer_provider = ? AND dr.fecha_end IS NULL) AS dealer_ids
           FROM datos_parametricos dp
           JOIN categorias_parametricas cp ON cp.id_categoria_parametrica = dp.id_categoria_parametrica AND cp.estado = 1
          WHERE dp.id_categoria_parametrica = 23 AND dp.estado = 1 AND (dp.id_dealer IS NULL OR dp.id_dealer = ?)
          ORDER BY dp.nombre`,
        [provider, provider],
      )
    ).map((r: any) => ({
      id: Number(r.id),
      label: String(r.label ?? ''),
      dealerIds: String(r.dealer_ids ?? '')
        .split(',')
        .map((x) => Number(x))
        .filter((n) => n > 0),
    }))

  /** El orden pedido (dealer, departamento, nombre) y, aparte, las mismas filas: un empate de nombres no decide nada. */
  const expectSameOptions = (got: Option[], expected: Option[]) => {
    expect(got.map((o) => `${o.sublabel}|${o.label}`)).toEqual(expected.map((o) => `${o.sublabel}|${o.label}`))
    const byId = (list: Option[]) => [...list].sort((a, b) => a.id - b.id)
    expect(byId(got)).toEqual(byId(expected))
  }
  const sortedDistricts = (list: Array<{ id: number; label: string; dealerIds: number[] }>) =>
    list.map((o) => ({ ...o, dealerIds: [...o.dealerIds].sort((a, b) => a - b) }))

  beforeAll(async () => {
    process.env.NODE_ENV = 'test'
    initializeTransactionalContext()
    moduleRef = await Test.createTestingModule({
      imports: [
        LoggerSystemModule,
        ConfigModule.forRoot({ load: [configuration], isGlobal: true }),
        TypeOrmModule.forRootAsync({
          useFactory: () => dataSourceOptions,
          dataSourceFactory: async (options) => addTransactionalDataSource(new DataSource(options ?? dataSourceOptions)),
        }),
        TypeOrmModule.forRootAsync({ name: SRS_CONNECTION, useFactory: () => srsDataSourceOptions }),
        SrsWorkOrdersModule,
      ],
    }).compile()
    app = moduleRef.createNestApplication({ logger: false })
    await configureApp(app)
    app.useLogger(false)
    await app.listen(0, '127.0.0.1')
    url = await app.getUrl()
    srs = moduleRef.get(`${SRS_CONNECTION}DataSource`) as DataSource

    adminGeneral = Number(
      (await one<{ id: unknown }>('SELECT u.id_usuario AS id FROM usuarios u WHERE u.id_rol = 1 AND u.estado = 1 AND u.is_inactive = 0 ORDER BY u.id_usuario LIMIT 1', [], 'un Admin General activo')).id,
    )
    adminCompany = Number(
      (
        await one<{ id: unknown }>(
          `SELECT u.id_usuario AS id FROM usuarios u JOIN USUARIO_ROL_REL urr ON urr.id_usuario = u.id_usuario AND urr.id_rol = 2
            WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? ORDER BY u.id_usuario LIMIT 1`,
          [AUTO_WAX],
          `un Admin Company activo de la empresa ${AUTO_WAX}`,
        )
      ).id,
    )
    userWithoutPermission = Number(
      (
        await one<{ id: unknown }>(
          `SELECT u.id_usuario AS id FROM usuarios u
            WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? AND COALESCE(u.id_rol, 0) NOT IN (1, 2)
              AND COALESCE(u.id_rol_system_v2, 0) = 0
              AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL urr WHERE urr.id_usuario = u.id_usuario AND urr.id_rol IN (1, 2))
            ORDER BY u.id_usuario LIMIT 1`,
          [AUTO_WAX],
          `un usuario activo de la empresa ${AUTO_WAX} sin rol de PRO`,
        )
      ).id,
    )
    const selectable = `FROM CONTRATISTA c LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa WHERE c.estado = 1 AND c.tipo_empresa = 1`
    await one(`SELECT c.id ${selectable} AND c.id = ? AND COALESCE(p.type, c.type) = 2`, [AUTO_WAX], `la empresa ${AUTO_WAX} como proveedora que se puede elegir`)
    otherProvider = Number(
      (
        await one<{ id: unknown }>(
          `SELECT c.id ${selectable} AND c.id <> ? AND COALESCE(p.type, c.type) = 2
              AND EXISTS (SELECT 1 FROM DEPARTMENT d WHERE d.id_dealer_provider = c.id AND d.estado = 1)
            ORDER BY c.id LIMIT 1`,
          [AUTO_WAX],
          'otra empresa proveedora con departamentos',
        )
      ).id,
    )
    // Dealers de Auto Wax con departamentos y servicios dados de baja; primero, uno al que Auto Wax le puso otro nombre.
    const rows: { id: unknown; renamed: unknown }[] = await srs.query(
      `SELECT dr.id_dealer_customer AS id, (dr.dealer_name <> '' AND dr.dealer_name <> c.razon_social) AS renamed
         FROM DEALER_REL dr JOIN CONTRATISTA c ON c.id = dr.id_dealer_customer
        WHERE dr.id_dealer_provider = ? AND dr.fecha_end IS NULL AND dr.estado = 1
          AND EXISTS (SELECT 1 FROM DEPARTMENT d JOIN INVOICE_SERVICE s ON s.id_department = d.id
                       WHERE d.id_dealer = dr.id_dealer_customer AND d.id_dealer_provider = dr.id_dealer_provider AND (s.estado <> 1 OR d.estado <> 1))
        ORDER BY renamed DESC, dr.id_dealer_customer LIMIT 6`,
      [AUTO_WAX],
    )
    if (rows.length < 2 || Number(rows[0].renamed) !== 1) {
      throw new Error(`La copia local no tiene dealers de la empresa ${AUTO_WAX} con otro nombre y con servicios dados de baja`)
    }
    dealers = rows.map((r) => Number(r.id))
    dealerCompany = Number(
      (
        await one<{ id: unknown }>(
          `SELECT c.id ${selectable} AND c.id IN (${marks(dealers)}) AND COALESCE(p.type, c.type) = 1 ORDER BY c.id LIMIT 1`,
          dealers,
          'una empresa de tipo dealer que se pueda elegir',
        )
      ).id,
    )
    const deps: { id: unknown }[] = await srs.query(
      `SELECT d.id FROM DEPARTMENT d WHERE d.estado = 1 AND d.id_dealer_provider = ? AND d.id_dealer IN (${marks(dealers)}) ORDER BY d.id LIMIT 3`,
      [AUTO_WAX, ...dealers],
    )
    departments = deps.map((r) => Number(r.id))
    if (!departments.length) throw new Error('Los dealers elegidos no tienen departamentos activos')
  }, 120000)

  afterAll(async () => {
    process.env.NODE_ENV = env
    await app?.close()
  })

  describe('Admin General con una empresa proveedora elegida', () => {
    it('departamentos: los de esa empresa, con el nombre que ella le puso al dealer, y con «Show deleted» también los dados de baja', async () => {
      const token = tokenOf(adminGeneral, AUTO_WAX)
      const active = await departmentsOf(AUTO_WAX, false)
      expect(active.length).toBeGreaterThan(0)
      const res = await get(`/departments?idDealer=${dealers.join(',')}`, token)
      expect(res.status).toBe(200)
      const body = await res.json()
      expect(body.truncated).toBe(false)
      expectSameOptions(body.results, active)

      // El dealer sale con el nombre del proveedor, que en estos dealers no es el de CONTRATISTA.
      const [{ razon }]: Array<{ razon: string }> = await srs.query('SELECT c.razon_social AS razon FROM CONTRATISTA c WHERE c.id = ?', [dealers[0]])
      const named = await srs.query('SELECT GET_DEALER_NAME_BY_PROVIDER(?, ?) AS name', [AUTO_WAX, dealers[0]])
      expect(named[0].name).not.toBe(razon)
      expect(body.results.some((o: Option) => o.sublabel === named[0].name)).toBe(true)
      expect(body.results.some((o: Option) => o.sublabel === razon)).toBe(false)

      const all = await departmentsOf(AUTO_WAX, true)
      const withDeleted = await (await get(`/departments?idDealer=${dealers.join(',')}&showDeleted=1`, token)).json()
      expectSameOptions(withDeleted.results, all)
    })

    it('servicios: activos, por departamento y con los dados de baja', async () => {
      const token = tokenOf(adminGeneral, AUTO_WAX)
      const active = await servicesOf(AUTO_WAX)
      expect(active.length).toBeGreaterThan(0)
      expectSameOptions((await (await get(`/services?idDealer=${dealers.join(',')}`, token)).json()).results, active)

      const byDepartment = await servicesOf(AUTO_WAX, { departments })
      expectSameOptions(
        (await (await get(`/services?idDealer=${dealers.join(',')}&idDepartment=${departments.join(',')}`, token)).json()).results,
        byDepartment,
      )

      const all = await servicesOf(AUTO_WAX, { withDeleted: true })
      expect(all.some((o) => o.inactive)).toBe(true)
      expectSameOptions((await (await get(`/services?idDealer=${dealers.join(',')}&showDeleted=1`, token)).json()).results, all)
    })

    it('distritos: los de esa empresa', async () => {
      const res = await get('/districts', tokenOf(adminGeneral, AUTO_WAX))
      expect(res.status).toBe(200)
      const body = await res.json()
      const expected = await districtsOf(AUTO_WAX)
      expect(expected.length).toBeGreaterThan(0)
      expect(sortedDistricts(body.results)).toEqual(expected)
    })

    it('manda la empresa del token, no la del encabezado', async () => {
      // Token: Auto Wax; encabezado: otra empresa. Responde con Auto Wax.
      const token = tokenOf(adminGeneral, AUTO_WAX)
      const deps = await (await get(`/departments?idDealer=${dealers.join(',')}`, token, otherProvider)).json()
      expectSameOptions(deps.results, await departmentsOf(AUTO_WAX, false))
      const districts = await (await get('/districts', token, otherProvider)).json()
      expect(sortedDistricts(districts.results)).toEqual(await districtsOf(AUTO_WAX))

      // Al revés: el token dice la otra empresa y el encabezado, Auto Wax. Los dealers de Auto Wax no traen nada suyo.
      const other = tokenOf(adminGeneral, otherProvider)
      const res = await get(`/departments?idDealer=${dealers.join(',')}`, other, AUTO_WAX)
      expect(res.status).toBe(200)
      expectSameOptions((await res.json()).results, await departmentsOf(otherProvider, false))
      expect(sortedDistricts((await (await get('/districts', other, AUTO_WAX)).json()).results)).toEqual(await districtsOf(otherProvider))
    })

    it('sin el encabezado de empresa responde igual: la empresa es la del token', async () => {
      const token = tokenOf(adminGeneral, AUTO_WAX)
      const deps = await get(`/departments?idDealer=${dealers.join(',')}`, token, null)
      expect(deps.status).toBe(200)
      expectSameOptions((await deps.json()).results, await departmentsOf(AUTO_WAX, false))
      const districts = await get('/districts', token, null)
      expect(districts.status).toBe(200)
      expect(sortedDistricts((await districts.json()).results)).toEqual(await districtsOf(AUTO_WAX))
      expectSameOptions((await (await get(`/services?idDealer=${dealers.join(',')}`, token, null)).json()).results, await servicesOf(AUTO_WAX))
    })

    it('ningún servicio sin nombre ni de otra empresa', async () => {
      const body = await (await get(`/services?idDealer=${dealers.join(',')}&showDeleted=1`, tokenOf(adminGeneral, AUTO_WAX))).json()
      expect(body.results.every((o: Option) => o.label !== '')).toBe(true)
      const foreign: Array<{ n: unknown }> = await srs.query(
        `SELECT COUNT(*) AS n FROM INVOICE_SERVICE s WHERE s.id IN (${marks(body.results.map((o: Option) => o.id))}) AND s.id_dealer_provider <> ?`,
        [...body.results.map((o: Option) => o.id), AUTO_WAX],
      )
      expect(Number(foreign[0].n)).toBe(0)
    })

    it('un pedido mal armado da 400: sin dealer o con un tope inválido', async () => {
      const token = tokenOf(adminGeneral, AUTO_WAX)
      expect((await get('/departments', token)).status).toBe(400)
      expect((await get('/services', token)).status).toBe(400)
      expect((await get(`/services?idDealer=${dealers[0]}&limit=0`, token)).status).toBe(400)
    })
  })

  describe('quién no entra', () => {
    const paths = () => ['/districts', `/departments?idDealer=${dealers.join(',')}`, `/services?idDealer=${dealers.join(',')}`]

    it('el mismo Admin General con una empresa dealer elegida: 403 en los tres combos', async () => {
      for (const path of paths()) expect((await get(path, tokenOf(adminGeneral, dealerCompany))).status).toBe(403)
    })

    it('sin encabezado de empresa: sin selección, 403 con el motivo; con una que no se puede elegir o una empresa dealer, 403', async () => {
      const [{ id }]: Array<{ id: unknown }> = await srs.query('SELECT MAX(c.id) + 1000 AS id FROM CONTRATISTA c')
      for (const path of paths()) {
        const none = await get(path, tokenOf(adminGeneral, null), null)
        expect(none.status).toBe(403)
        expect((await none.json()).message).toBe(WO_NO_COMPANY_MESSAGE)
        expect((await get(path, tokenOf(adminGeneral, Number(id)), null)).status).toBe(403)
        expect((await get(path, tokenOf(adminGeneral, dealerCompany), null)).status).toBe(403)
      }
    })

    it('el mismo Admin General sin empresa elegida en el token: 403 con el motivo, aunque el encabezado traiga una', async () => {
      for (const path of paths()) {
        const res = await get(path, tokenOf(adminGeneral, null), AUTO_WAX)
        expect(res.status).toBe(403)
        expect((await res.json()).message).toBe(WO_NO_COMPANY_MESSAGE)
      }
    })

    it('el mismo Admin General con un número que no es una empresa que se pueda elegir: 403', async () => {
      const [{ id }]: Array<{ id: unknown }> = await srs.query('SELECT MAX(c.id) + 1000 AS id FROM CONTRATISTA c')
      for (const path of paths()) expect((await get(path, tokenOf(adminGeneral, Number(id)))).status).toBe(403)
    })

    it('un Admin Company y un usuario sin el permiso: 403', async () => {
      for (const path of paths()) {
        expect((await get(path, tokenOf(adminCompany, null))).status).toBe(403)
        expect((await get(path, tokenOf(userWithoutPermission, null))).status).toBe(403)
      }
    })

    it('sin token: 401', async () => {
      for (const path of paths()) expect((await get(path, null)).status).toBe(401)
    })
  })

  it('solo los servicios asignados al usuario, cuando la pantalla lo pide (lo usa la etapa que abra Work Orders a más roles)', async () => {
    const row = await one<{ id: unknown }>(
      `SELECT usr.id_usuario AS id
         FROM USUARIO_SERVICE_REL usr
         JOIN INVOICE_SERVICE s ON s.id = usr.id_service AND s.estado = 1
         JOIN DEPARTMENT d ON d.id = s.id_department
        WHERE d.id_dealer_provider = ? AND d.id_dealer IN (${marks(dealers)})
        GROUP BY usr.id_usuario ORDER BY COUNT(*) DESC, usr.id_usuario LIMIT 1`,
      [AUTO_WAX, ...dealers],
      'un usuario con servicios asignados en esos dealers',
    )
    const user = Number(row.id)
    const expected = await servicesOf(AUTO_WAX, { user })
    expect(expected.length).toBeGreaterThan(0)
    expect(expected.length).toBeLessThan((await servicesOf(AUTO_WAX)).length)
    const got = await moduleRef.get(InvoiceService, { strict: false }).lookupServicesCore({
      idDealerProvider: AUTO_WAX,
      idUsuario: user,
      dealerIds: dealers,
      departmentIds: [],
      skipDealerRestriction: true,
      dealerNameByProvider: true,
      onlyServicesOfUser: user,
      limit: 5000,
    })
    expectSameOptions(got.results, expected)
  })
})
