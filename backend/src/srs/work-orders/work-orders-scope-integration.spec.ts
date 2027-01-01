/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * El alcance de las lecturas de Work Orders, sobre la copia local (plans/plan-wo-v0-e1-lista, C5; §7.1, §15 y §16 G1).
 * **Solo lee**: lo único que escribe la etapa (el registro de acceso con una IP válida) está en un archivo aparte que no
 * corre solo.
 *
 * Por HTTP, con la app armada como en producción y tokens firmados como los de legacy:
 * - cada endpoint con id (`detail`, `log`, `files-access`): 200 para una WO de la empresa de la sesión; 403 para una WO de
 *   otra empresa, para una WO que la lista esconde por cada rama de L-048 y para un id que no existe (misma respuesta:
 *   no se dice si existe); 400 si el id no es un número;
 * - cada endpoint: 403 para un Admin Company y 401 sin token;
 * - el combo de contactos: solo los de la empresa de la sesión, aunque el dealer tenga contactos de otro proveedor o sin
 *   proveedor.
 * Sobre el núcleo, con un interno real no administrador: 403 para una WO de un dealer que el usuario no tiene.
 */
import 'dotenv/config'
import { ForbiddenException, INestApplication } from '@nestjs/common'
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
import { SrsAuthContextService } from 'src/srs/auth/srs-auth-context.service'
import { localCopy } from 'src/testing/local-copy'
import { WorkOrdersReadCore } from './service/work-orders-read.core'
import { SrsWorkOrdersModule } from './srs-work-orders.module'
import { WO_VIEW_FLAG_NAMES } from './work-orders-view-by-dealer'
import { loadWoViewer } from './work-orders-viewer'

localCopy()

const BASE = '/api/srs/work-orders'
const WITH_ID = ['detail', 'log', 'files-access'] as const

describe('Work Orders — alcance de las lecturas, por HTTP contra la copia local (solo lee)', () => {
  jest.setTimeout(600_000)
  let moduleRef: TestingModule
  let app: INestApplication
  let url: string
  let srs: DataSource
  let core: WorkOrdersReadCore
  let auth: SrsAuthContextService
  const env = process.env.NODE_ENV

  let adminGeneral: number
  /** La empresa de la sesión: una proveedora que el Admin General puede elegir, la que más WO activas tiene. */
  let company: number
  let adminCompany: number
  let ownWo: number
  let deletedWo: number
  let otherCompanyWo: number
  /** L-048 (a): WO de un externo, In Transit, sin aprobar y con «no mostrar hasta aprobar». */
  let hiddenExternal: { id: number; company: number }
  /** L-048 (b): WO hija con servicio asociado demorado. */
  let hiddenDelayed: { id: number; company: number }
  let countLogIp: number

  /** Un token como los de legacy: `{ data: { id, codigoInterno, idUsuarioRolrel } }`, HS256 con la clave compartida. */
  const tokenOf = (idUsuario: number, selection: number | null) =>
    new JwtService({}).sign({ data: { id: idUsuario, codigoInterno: '', idUsuarioRolrel: selection } }, { secret: process.env.JWT_SECRET, algorithm: 'HS256' })

  const get = (path: string, token: string | null) => fetch(`${url}${BASE}${path}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} })

  const one = async <T = Record<string, any>>(sql: string, params: unknown[], missing: string): Promise<T> => {
    const rows: T[] = await srs.query(sql, params)
    if (!rows.length) throw new Error(`La copia local no tiene ${missing}`)
    return rows[0]
  }

  /** Empresas que el selector de legacy ofrece al Admin General y que son del lado proveedor (las que pasan la puerta). */
  const SELECTABLE_PROVIDER = `c.estado = 1 AND c.tipo_empresa = 1 AND COALESCE((SELECT p.type FROM CONTRATISTA p WHERE p.id = c.id_empresa), c.type) = 2`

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
    core = moduleRef.get(WorkOrdersReadCore)
    auth = moduleRef.get(SrsAuthContextService)

    adminGeneral = Number((await one('SELECT u.id_usuario AS id FROM usuarios u WHERE u.id_rol = 1 AND u.estado = 1 AND u.is_inactive = 0 ORDER BY u.id_usuario LIMIT 1', [], 'un Admin General activo')).id)
    // La empresa: proveedora elegible, con un Admin Company activo, y la que más WO recientes tiene.
    company = Number(
      (
        await one(
          `SELECT c.id AS id
             FROM CONTRATISTA c
             JOIN INVOICE i ON i.id_dealer_provider = c.id AND i.estado = 1 AND i.id > (SELECT MAX(id) - 200000 FROM INVOICE)
            WHERE ${SELECTABLE_PROVIDER}
              AND EXISTS (SELECT 1 FROM usuarios u JOIN USUARIO_ROL_REL urr ON urr.id_usuario = u.id_usuario AND urr.id_rol = 2
                           WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = c.id)
            GROUP BY c.id ORDER BY COUNT(*) DESC, c.id LIMIT 1`,
          [],
          'una empresa proveedora elegible con WO recientes y un Admin Company',
        )
      ).id,
    )
    adminCompany = Number(
      (
        await one(
          `SELECT u.id_usuario AS id FROM usuarios u JOIN USUARIO_ROL_REL urr ON urr.id_usuario = u.id_usuario AND urr.id_rol = 2
            WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? ORDER BY u.id_usuario LIMIT 1`,
          [company],
          'un Admin Company activo de esa empresa',
        )
      ).id,
    )
    // Una WO activa de la empresa que la lista muestra (ninguna rama de L-048), con servicios y movimientos.
    ownWo = Number(
      (
        await one(
          `SELECT i.id AS id FROM INVOICE i LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
            WHERE i.id_dealer_provider = ? AND i.estado = 1 AND i.approved = 1
              AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
              AND EXISTS (SELECT 1 FROM INVOICE_SERVICE_REL isr WHERE isr.id_invoice = i.id)
              AND EXISTS (SELECT 1 FROM LOG_CHANGE l WHERE l.id_invoice = i.id)
            ORDER BY i.id DESC LIMIT 1`,
          [company],
          'una WO activa y aprobada de la empresa, con servicios e historial',
        )
      ).id,
    )
    deletedWo = Number(
      (
        await one(
          `SELECT i.id AS id FROM INVOICE i LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
            WHERE i.id_dealer_provider = ? AND i.estado = 0 AND (i.approved IS NULL OR i.approved = 1)
              AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
            ORDER BY i.id DESC LIMIT 1`,
          [company],
          'una WO eliminada de la empresa',
        )
      ).id,
    )
    otherCompanyWo = Number(
      (await one('SELECT i.id AS id FROM INVOICE i WHERE i.id_dealer_provider <> ? AND i.estado = 1 AND i.approved = 1 ORDER BY i.id DESC LIMIT 1', [company], 'una WO activa de otra empresa')).id,
    )
    const hidden = async (condition: string, missing: string) => {
      const row = await one(
        `SELECT i.id AS id, i.id_dealer_provider AS company
           FROM INVOICE i
           JOIN CONTRATISTA c ON c.id = i.id_dealer_provider
           LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
          WHERE ${SELECTABLE_PROVIDER} AND ${condition}
          ORDER BY i.id DESC LIMIT 1`,
        [],
        missing,
      )
      return { id: Number(row.id), company: Number(row.company) }
    }
    hiddenExternal = await hidden(
      `i.not_show_until_approve = 1 AND i.approved = 0 AND i.id_workflow = 15 AND IS_USER_EXTERNAL(i.id_author) = 1
       AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)`,
      'una WO de un externo, In Transit, sin aprobar y con «no mostrar hasta aprobar» (L-048 a)',
    )
    hiddenDelayed = await hidden(
      `ia.has_delay_associate_service = 1 AND ia.id_work_order_main IS NOT NULL
       AND NOT (i.not_show_until_approve = 1 AND COALESCE(i.approved, 1) = 0 AND i.id_workflow = 15)`,
      'una WO hija con servicio asociado demorado (L-048 b)',
    )
    countLogIp = Number((await one('SELECT COUNT(*) AS n FROM LOG_IP', [], 'LOG_IP')).n)
  })

  afterAll(async () => {
    // Esta prueba no escribe: LOG_IP queda como estaba.
    if (srs?.isInitialized) {
      const [{ n }]: Array<{ n: unknown }> = await srs.query('SELECT COUNT(*) AS n FROM LOG_IP')
      expect(Number(n)).toBe(countLogIp)
    }
    process.env.NODE_ENV = env
    await app?.close()
  })

  describe.each(WITH_ID)('GET /:idInvoice/%s', (endpoint) => {
    it('200 para una WO de la empresa de la sesión, también eliminada', async () => {
      const token = tokenOf(adminGeneral, company)
      expect((await get(`/${ownWo}/${endpoint}`, token)).status).toBe(200)
      expect((await get(`/${deletedWo}/${endpoint}`, token)).status).toBe(200)
    })

    it('403 «Forbidden» para una WO de otra empresa, igual que para una que no existe', async () => {
      const token = tokenOf(adminGeneral, company)
      const other = await get(`/${otherCompanyWo}/${endpoint}`, token)
      expect(other.status).toBe(403)
      const missing = await get(`/2000000000/${endpoint}`, token)
      expect(missing.status).toBe(403)
      // La misma respuesta: no se dice si existe.
      expect(((await other.json()) as any).message).toBe('Forbidden')
      expect(((await missing.json()) as any).message).toBe('Forbidden')
    })

    it('403 para una WO que la lista esconde por L-048, en sus dos ramas (vale para el Admin General)', async () => {
      for (const wo of [hiddenExternal, hiddenDelayed]) {
        // Con la empresa de esa WO elegida: no es por la empresa que no la ve.
        const res = await get(`/${wo.id}/${endpoint}`, tokenOf(adminGeneral, wo.company))
        expect({ wo: wo.id, status: res.status }).toEqual({ wo: wo.id, status: 403 })
      }
    })

    it('403 para un Admin Company (hasta la etapa 5 entra solo el Admin General) y 401 sin token', async () => {
      expect((await get(`/${ownWo}/${endpoint}`, tokenOf(adminCompany, null))).status).toBe(403)
      expect((await get(`/${ownWo}/${endpoint}`, tokenOf(adminCompany, company))).status).toBe(403)
      expect((await get(`/${ownWo}/${endpoint}`, null)).status).toBe(401)
    })

    it('403 con el Admin General sin empresa elegida, y 400 si el id no es un número', async () => {
      expect((await get(`/${ownWo}/${endpoint}`, tokenOf(adminGeneral, null))).status).toBe(403)
      expect((await get(`/abc/${endpoint}`, tokenOf(adminGeneral, company))).status).toBe(400)
    })
  })

  it('files-access devuelve el auto de la WO y el ambiente de prueba', async () => {
    const res = await get(`/${ownWo}/files-access`, tokenOf(adminGeneral, company))
    const [{ idCar }]: Array<{ idCar: unknown }> = await srs.query('SELECT id_car AS idCar FROM INVOICE WHERE id = ?', [ownWo])
    expect(await res.json()).toEqual({ idCar: Number(idCar), env: 'test' })
  })

  it('/config, /notices y /lookups/contacts: 403 para un Admin Company, 401 sin token, 400 sin dealer donde hace falta', async () => {
    const dealer = Number((await one('SELECT d.id_dealer AS id FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department WHERE i.id = ?', [ownWo], 'el dealer de la WO')).id)
    for (const path of ['/config', `/notices?dealerIds=${dealer}`, `/lookups/contacts?dealerIds=${dealer}&type=salesperson`]) {
      expect({ path, status: (await get(path, tokenOf(adminCompany, company))).status }).toEqual({ path, status: 403 })
      expect({ path, status: (await get(path, null)).status }).toEqual({ path, status: 401 })
      expect({ path, status: (await get(path, tokenOf(adminGeneral, company))).status }).toEqual({ path, status: 200 })
    }
    expect((await get('/notices', tokenOf(adminGeneral, company))).status).toBe(400)
    expect((await get('/lookups/contacts?type=salesperson', tokenOf(adminGeneral, company))).status).toBe(400)
    expect((await get(`/lookups/contacts?dealerIds=${dealer}&type=inspector`, tokenOf(adminGeneral, company))).status).toBe(400)
  })

  it('/config para el Admin General: la forma del contrato, sin mapa, sin TAG ni Qty en columna propia', async () => {
    const res = await get('/config?dealerIds=1,2', tokenOf(adminGeneral, company))
    const body = (await res.json()) as any
    const flags = await one('SELECT c.has_final_inspect AS f, c.has_internal_inspect AS i, c.has_notify_funcion AS n FROM CONTRATISTA c WHERE c.id = ?', [company], 'la empresa')
    expect(Object.keys(body).sort()).toEqual(['company', 'permissions', 'refreshSeconds', 'view'])
    expect(body.refreshSeconds).toBeGreaterThanOrEqual(30)
    expect(Object.keys(body.company).sort()).toEqual(['altStatusNames', 'hasFinalInspect', 'hasInternalInspect', 'hasNotify', 'promiseRowHighlight'])
    expect(body.company).toMatchObject({ hasFinalInspect: Number(flags.f) === 1, hasInternalInspect: Number(flags.i) === 1, hasNotify: Number(flags.n) !== 0 })
    expect(body.permissions).toEqual({ districtFilter: true, surveyFilters: true })
    expect(body.view.hasMap).toBe(false)
    expect(body.view.byDealer).toBeNull()
    expect(Object.keys(body.view.fallback).sort()).toEqual([...WO_VIEW_FLAG_NAMES].sort())
    expect(Object.entries(body.view.fallback).filter(([, v]) => v === false).map(([k]) => k).sort()).toEqual(['hasQtyOwnColumn', 'viewTag'])
  })

  it('POST /access-log: 401 sin token, 403 para un Admin Company y 204 sin el encabezado de la IP, sin escribir nada', async () => {
    const post = (token: string | null) => fetch(`${url}${BASE}/access-log`, { method: 'POST', headers: token ? { Authorization: `Bearer ${token}` } : {} })
    expect((await post(null)).status).toBe(401)
    expect((await post(tokenOf(adminCompany, company))).status).toBe(403)
    // Sin `x-srs-client-ip` no hay IP acreditada: responde 204 y no registra (ni `x-forwarded-for` ni la conexión cuentan).
    const res = await fetch(`${url}${BASE}/access-log`, { method: 'POST', headers: { Authorization: `Bearer ${tokenOf(adminGeneral, company)}`, 'x-forwarded-for': '203.0.113.7' } })
    expect(res.status).toBe(204)
    const [{ n }]: Array<{ n: unknown }> = await srs.query('SELECT COUNT(*) AS n FROM LOG_IP')
    expect(Number(n)).toBe(countLogIp)
  })

  describe('el combo de contactos: siempre los de la empresa de la sesión', () => {
    const TYPES: Record<string, number> = { salesperson: 1, technician: 3, advisor: 4 }

    /** Lo que tiene que salir, escrito acá aparte: los nombres de los contactos activos de ese tipo, esa empresa y esos dealers. */
    const expectedNames = async (provider: number, dealers: number[], type: number, search?: string): Promise<string[]> => {
      const rows: Array<{ name: unknown }> = await srs.query(
        `SELECT p.nombre AS name FROM PHONE p
          WHERE p.estado = 1 AND p.type_contact = ${type} AND p.id_dealer_provider = ${provider} AND p.id_dealer IN (${dealers.join(',')})
            ${search ? 'AND (p.nombre LIKE ? OR p.phone LIKE ?)' : ''}
          GROUP BY p.nombre ORDER BY p.nombre`,
        search ? [`%${search}%`, `%${search}%`] : [],
      )
      return rows.map((r) => String(r.name))
    }

    it('un dealer con contactos de dos proveedores devuelve solo los propios', async () => {
      const row = await one(
        `SELECT p.id_dealer AS dealer, p.type_contact AS type, MIN(c.id) AS provider
           FROM PHONE p
           JOIN CONTRATISTA c ON c.id = p.id_dealer_provider AND ${SELECTABLE_PROVIDER}
          WHERE p.estado = 1 AND p.type_contact IN (1, 3, 4)
            AND EXISTS (SELECT 1 FROM PHONE o WHERE o.estado = 1 AND o.id_dealer = p.id_dealer AND o.type_contact = p.type_contact
                         AND o.id_dealer_provider IS NOT NULL AND o.id_dealer_provider <> p.id_dealer_provider)
          GROUP BY p.id_dealer, p.type_contact ORDER BY COUNT(*) DESC, p.id_dealer LIMIT 1`,
        [],
        'un dealer con contactos activos de dos proveedores, uno de ellos elegible',
      )
      const dealer = Number(row.dealer)
      const provider = Number(row.provider)
      const typeName = Object.keys(TYPES).find((k) => TYPES[k] === Number(row.type))!
      const res = await get(`/lookups/contacts?dealerIds=${dealer}&type=${typeName}`, tokenOf(adminGeneral, provider))
      expect(res.status).toBe(200)
      const body = (await res.json()) as { results: Array<{ id: number; label: string }>; truncated: boolean }
      expect(body.truncated).toBe(false)
      expect(body.results.map((r) => r.label)).toEqual(await expectedNames(provider, [dealer], Number(row.type)))
      expect(body.results.length).toBeGreaterThan(0)
      // Cada id devuelto es un contacto de esa empresa, de ese dealer y de ese tipo.
      const owners: Array<{ id: unknown; provider: unknown; dealer: unknown; type: unknown; name: unknown }> = await srs.query(
        `SELECT p.id, p.id_dealer_provider AS provider, p.id_dealer AS dealer, p.type_contact AS type, p.nombre AS name FROM PHONE p WHERE p.id IN (${body.results.map((r) => r.id).join(',')})`,
      )
      expect(owners).toHaveLength(body.results.length)
      for (const o of owners) expect({ id: Number(o.id), provider: Number(o.provider), dealer: Number(o.dealer), type: Number(o.type) }).toEqual({ id: Number(o.id), provider, dealer, type: Number(row.type) })
      // Y hay contactos del otro proveedor con otros nombres que no salieron.
      const foreign: Array<{ name: unknown }> = await srs.query(
        `SELECT DISTINCT p.nombre AS name FROM PHONE p WHERE p.estado = 1 AND p.id_dealer = ? AND p.type_contact = ? AND p.id_dealer_provider <> ?
            AND p.nombre NOT IN (SELECT o.nombre FROM PHONE o WHERE o.estado = 1 AND o.id_dealer = ? AND o.type_contact = ? AND o.id_dealer_provider = ?)`,
        [dealer, Number(row.type), provider, dealer, Number(row.type), provider],
      )
      const labels = new Set(body.results.map((r) => r.label.toUpperCase()))
      for (const f of foreign) expect(labels.has(String(f.name).toUpperCase())).toBe(false)
    })

    it('los contactos sin proveedor no salen; y el texto busca en el nombre y en el teléfono', async () => {
      const row = await one(
        `SELECT p.id_dealer AS dealer, p.type_contact AS type, MIN(c.id) AS provider
           FROM PHONE p
           JOIN CONTRATISTA c ON c.id = p.id_dealer_provider AND ${SELECTABLE_PROVIDER}
          WHERE p.estado = 1 AND p.type_contact IN (1, 3, 4)
            AND EXISTS (SELECT 1 FROM PHONE o WHERE o.estado = 1 AND o.id_dealer = p.id_dealer AND o.type_contact = p.type_contact AND o.id_dealer_provider IS NULL)
          GROUP BY p.id_dealer, p.type_contact ORDER BY COUNT(*) DESC, p.id_dealer LIMIT 1`,
        [],
        'un dealer con contactos de una empresa elegible y contactos sin proveedor',
      )
      const dealer = Number(row.dealer)
      const provider = Number(row.provider)
      const type = Number(row.type)
      const typeName = Object.keys(TYPES).find((k) => TYPES[k] === type)!
      const token = tokenOf(adminGeneral, provider)
      const all = (await (await get(`/lookups/contacts?dealerIds=${dealer}&type=${typeName}`, token)).json()) as { results: Array<{ id: number; label: string }> }
      expect(all.results.map((r) => r.label)).toEqual(await expectedNames(provider, [dealer], type))
      const orphanIds: Array<{ id: unknown }> = await srs.query('SELECT p.id FROM PHONE p WHERE p.estado = 1 AND p.id_dealer = ? AND p.type_contact = ? AND p.id_dealer_provider IS NULL', [dealer, type])
      const returned = new Set(all.results.map((r) => r.id))
      for (const o of orphanIds) expect(returned.has(Number(o.id))).toBe(false)

      const term = all.results[0].label.slice(0, 3)
      const searched = (await (await get(`/lookups/contacts?dealerIds=${dealer}&type=${typeName}&search=${encodeURIComponent(term)}`, token)).json()) as { results: Array<{ label: string }> }
      expect(searched.results.map((r) => r.label)).toEqual(await expectedNames(provider, [dealer], type, term))
      expect(searched.results.length).toBeGreaterThan(0)
    })
  })

  describe('sobre el núcleo, con un interno real no administrador (hoy la puerta deja pasar solo al Admin General)', () => {
    it('403 para una WO de un dealer que el usuario no tiene; la lee si el dealer es suyo', async () => {
      // Un interno de la empresa con dealers asignados, y una WO visible de un dealer suyo y otra de uno que no.
      const user = await one(
        `SELECT u.id_usuario AS id
           FROM usuarios u
          WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? AND COALESCE(u.id_rol, 0) NOT IN (1, 2)
            AND IS_USER_DEALER(u.id_usuario) = 0
            AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL a WHERE a.id_usuario = u.id_usuario AND a.id_rol IN (1, 2))
            AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL q JOIN ROL r ON r.id_rol = q.id_rol AND r.estado = 1 WHERE q.id_usuario = u.id_usuario AND q.has_quick_wo = 1)
            AND EXISTS (SELECT 1 FROM USUARIO_ROL_REL rr JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 AND r.tipo = 1 WHERE rr.id_usuario = u.id_usuario AND rr.id_dealer_asigned > 0)
            AND (SELECT COUNT(DISTINCT rr.id_dealer_asigned) FROM USUARIO_ROL_REL rr JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 WHERE rr.id_usuario = u.id_usuario) BETWEEN 1 AND 3
            AND EXISTS (SELECT 1 FROM USUARIO_ROL_REL rr
                          JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 AND r.tipo = 1
                          JOIN DEPARTMENT d ON d.id_dealer = rr.id_dealer_asigned
                          JOIN INVOICE i ON i.id_department = d.id AND i.id_dealer_provider = ? AND i.estado = 1
                               AND (i.approved IS NULL OR i.approved = 1) AND i.id > (SELECT MAX(id) - 400000 FROM INVOICE)
                         WHERE rr.id_usuario = u.id_usuario)
          ORDER BY u.id_usuario DESC LIMIT 1`,
        [company, company],
        'un interno no administrador de la empresa con pocos dealers asignados y WO recientes en ellos',
      )
      const idUsuario = Number(user.id)
      const visible = (allowed: 0 | 1) =>
        one(
          `SELECT i.id AS id FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
            WHERE i.id_dealer_provider = ? AND i.estado = 1 AND (i.approved IS NULL OR i.approved = 1)
              AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
              AND i.id > (SELECT MAX(id) - 400000 FROM INVOICE)
              AND RESTRICTION_DEALER_V2(?, d.id_dealer) = ?
            ORDER BY i.id DESC LIMIT 1`,
          [company, idUsuario, allowed],
          allowed ? 'una WO de un dealer del usuario' : 'una WO de un dealer que el usuario no tiene',
        )
      const mine = Number((await visible(1)).id)
      const notMine = Number((await visible(0)).id)

      const ctx = await auth.resolveContext(idUsuario, null)
      expect(ctx.idRol).not.toBe(1)
      expect(ctx.idRol).not.toBe(2)
      const viewer = await loadWoViewer(srs, ctx, company)
      await expect(core.assertWoReadable(viewer, notMine)).rejects.toThrow(new ForbiddenException('Forbidden'))
      await expect(core.filesAccess(viewer, notMine)).rejects.toThrow(new ForbiddenException('Forbidden'))
      await expect(core.log(viewer, notMine, { viewPiecework: false })).rejects.toThrow(new ForbiddenException('Forbidden'))
      expect((await core.assertWoReadable(viewer, mine)).id).toBe(mine)
      // Y una WO de otra empresa tampoco, aunque el id exista.
      await expect(core.assertWoReadable(viewer, otherCompanyWo)).rejects.toThrow(new ForbiddenException('Forbidden'))
      // Las dos ramas de L-048 valen igual para él (con la empresa de esa WO como sesión).
      for (const wo of [hiddenExternal, hiddenDelayed]) {
        await expect(core.assertWoReadable({ ...viewer, idCompany: wo.company, idRol: 1 }, wo.id)).rejects.toThrow(new ForbiddenException('Forbidden'))
      }
    })
  })
})
