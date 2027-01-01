/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ⚠️ **ESTA PRUEBA ESCRIBE EN LA BASE LOCAL** (inserta y borra filas propias de `LOG_IP`). **No corre sola**: el archivo
 * termina en `-spec.ts`, no en `.spec.ts`, así que ni `npm test`, ni `test:unit`, ni `test:integration`, ni el gate lo
 * levantan (Jest busca `.spec.ts`), y tampoco entra en el build (`tsconfig.build.json` saca `**\/*spec.ts`).
 *
 * Quedó escrita y **sin correr** el 30/12/2026 (plans/plan-wo-v0-e1-lista, T3; §17 G1 y §18): la sesión que la escribió no
 * tenía permiso de escritura en la base local. Para correrla, con permiso de Ignacio del momento (regla
 * `no-db-writes-without-permission`):
 *
 *   npm --prefix v0-payroll-dashboard/backend run test -- --ci --runInBand --testRegex 'ESCRIBE-no-corre-sola-spec\.ts$'
 *
 * Qué prueba (§17 G1), por HTTP, con la app armada como en producción:
 * - dos aperturas con la misma IP dejan **una** fila con `app = 'PRO'`, y las dos responden 204;
 * - otra IP deja una segunda fila;
 * - la IP sale solo de `x-srs-client-ip`: `x-forwarded-for` no registra nada;
 * - la IP se guarda cortada a 32;
 * - `GET /config` no escribe nada.
 * El caso «la tabla sin permiso: la pantalla abre igual» está en la unitaria (`work-orders-read.spec.ts`), con el runner
 * de SQL simulado: acá no se le saca un permiso a la cuenta.
 *
 * Limpieza: borra **solo** las filas que creó (por su id, mayores a la marca tomada antes de escribir, de ese usuario, con
 * `app = 'PRO'` y las IP de documentación de acá). Si el Admin General ya tenía una fila `PRO` con alguna de esas IP, la
 * prueba se corta antes de escribir.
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
import { NO_MARK, localCopy } from 'src/testing/local-copy'
import { SrsWorkOrdersModule } from './srs-work-orders.module'
import { WO_ACCESS_LOG_APP, WO_CLIENT_IP_HEADER } from './work-orders-access-log'

localCopy()

const BASE = '/api/srs/work-orders'
/** Direcciones reservadas para documentación (RFC 5737 y RFC 3849): no son de nadie. */
const IP_A = '203.0.113.71'
const IP_B = '198.51.100.72'
const IP_LONG = '2001:0db8:85a3:0000:0000:8a2e:0370:7334'
const TEST_IPS = [IP_A, IP_B, IP_LONG.slice(0, 32), '192.0.2.73']

describe('Work Orders — registro de acceso en LOG_IP (ESCRIBE en la copia local)', () => {
  jest.setTimeout(120_000)
  let moduleRef: TestingModule
  let app: INestApplication
  let url: string
  let srs: DataSource
  const env = process.env.NODE_ENV
  let adminGeneral: number
  let company: number
  /** Marca «lo creado después de este id»: si el `beforeAll` se corta antes de leerla, la limpieza no encuentra nada. */
  let maxLogIp = NO_MARK

  const tokenOf = (idUsuario: number, selection: number | null) =>
    new JwtService({}).sign({ data: { id: idUsuario, codigoInterno: '', idUsuarioRolrel: selection } }, { secret: process.env.JWT_SECRET, algorithm: 'HS256' })
  const open = (headers: Record<string, string>) =>
    fetch(`${url}${BASE}/access-log`, { method: 'POST', headers: { Authorization: `Bearer ${tokenOf(adminGeneral, company)}`, ...headers } })
  const rowsOf = (): Promise<Array<{ id: unknown; ip: unknown; app: unknown; date_added: unknown }>> =>
    srs.query('SELECT id, ip, app, date_added FROM LOG_IP WHERE id_usuario = ? AND app = ? AND id > ? ORDER BY id', [adminGeneral, WO_ACCESS_LOG_APP, maxLogIp])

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
        TypeOrmModule.forRootAsync({ name: SRS_CONNECTION, useFactory: () => ({ ...srsDataSourceOptions, logging: false }) }),
        SrsWorkOrdersModule,
      ],
    }).compile()
    app = moduleRef.createNestApplication({ logger: false })
    await configureApp(app)
    app.useLogger(false)
    await app.listen(0, '127.0.0.1')
    url = await app.getUrl()
    srs = moduleRef.get(`${SRS_CONNECTION}DataSource`) as DataSource

    const [general]: any[] = await srs.query('SELECT u.id_usuario AS id FROM usuarios u WHERE u.id_rol = 1 AND u.estado = 1 AND u.is_inactive = 0 ORDER BY u.id_usuario LIMIT 1')
    if (!general) throw new Error('La copia local no tiene un Admin General activo')
    adminGeneral = Number(general.id)
    const [provider]: any[] = await srs.query(
      `SELECT c.id AS id FROM CONTRATISTA c
        WHERE c.estado = 1 AND c.tipo_empresa = 1 AND COALESCE((SELECT p.type FROM CONTRATISTA p WHERE p.id = c.id_empresa), c.type) = 2
          AND EXISTS (SELECT 1 FROM DEPARTMENT d WHERE d.id_dealer_provider = c.id AND d.estado = 1)
        ORDER BY c.id LIMIT 1`,
    )
    if (!provider) throw new Error('La copia local no tiene una empresa proveedora elegible')
    company = Number(provider.id)

    // Antes de la primera escritura: ninguna fila previa con las IP de la prueba, y la marca.
    const previous: any[] = await srs.query(`SELECT id FROM LOG_IP WHERE id_usuario = ? AND app = ? AND ip IN (${TEST_IPS.map(() => '?').join(',')})`, [adminGeneral, WO_ACCESS_LOG_APP, ...TEST_IPS])
    if (previous.length) throw new Error('LOG_IP ya tiene filas PRO del Admin General con las IP de la prueba: no se escribe nada')
    const [mark]: any[] = await srs.query('SELECT COALESCE(MAX(id), 0) AS m FROM LOG_IP')
    maxLogIp = Number(mark.m)
  })

  afterAll(async () => {
    if (srs?.isInitialized && maxLogIp !== NO_MARK) {
      await srs.query(`DELETE FROM LOG_IP WHERE id > ? AND id_usuario = ? AND app = ? AND ip IN (${TEST_IPS.map(() => '?').join(',')})`, [maxLogIp, adminGeneral, WO_ACCESS_LOG_APP, ...TEST_IPS])
    }
    process.env.NODE_ENV = env
    await app?.close()
  })

  it('dos aperturas con la misma IP dejan una fila con app = PRO y las dos responden 204; se conserva la primera fecha', async () => {
    expect((await open({ [WO_CLIENT_IP_HEADER]: IP_A })).status).toBe(204)
    const first = await rowsOf()
    expect(first.map((r) => [String(r.ip), String(r.app)])).toEqual([[IP_A, 'PRO']])
    expect((await open({ [WO_CLIENT_IP_HEADER]: IP_A })).status).toBe(204)
    const second = await rowsOf()
    expect(second).toHaveLength(1)
    expect(second[0].id).toBe(first[0].id)
    expect(String(second[0].date_added)).toBe(String(first[0].date_added))
  })

  it('otra IP deja una segunda fila', async () => {
    expect((await open({ [WO_CLIENT_IP_HEADER]: IP_B })).status).toBe(204)
    expect((await rowsOf()).map((r) => String(r.ip))).toEqual([IP_A, IP_B])
  })

  it('la IP sale solo del encabezado interno: sin él, o con algo que no es una IP, responde 204 y no registra', async () => {
    const before = (await rowsOf()).length
    expect((await open({ 'x-forwarded-for': '192.0.2.73' })).status).toBe(204)
    expect((await open({ [WO_CLIENT_IP_HEADER]: 'not-an-ip' })).status).toBe(204)
    expect((await open({ [WO_CLIENT_IP_HEADER]: '192.0.2.73, 10.0.0.1' })).status).toBe(204)
    expect((await rowsOf()).length).toBe(before)
  })

  it('una IPv6 larga se guarda cortada a 32, como legacy', async () => {
    expect((await open({ [WO_CLIENT_IP_HEADER]: IP_LONG })).status).toBe(204)
    expect((await rowsOf()).map((r) => String(r.ip))).toContain(IP_LONG.slice(0, 32))
    // Y una segunda apertura con la misma IP no duplica (la consulta previa compara el valor ya cortado).
    const before = (await rowsOf()).length
    expect((await open({ [WO_CLIENT_IP_HEADER]: IP_LONG })).status).toBe(204)
    expect((await rowsOf()).length).toBe(before)
  })

  it('GET /config no escribe nada', async () => {
    const [{ n: before }]: any[] = await srs.query('SELECT COUNT(*) AS n FROM LOG_IP')
    const res = await fetch(`${url}${BASE}/config`, { headers: { Authorization: `Bearer ${tokenOf(adminGeneral, company)}`, [WO_CLIENT_IP_HEADER]: '192.0.2.73' } })
    expect(res.status).toBe(200)
    const [{ n: after }]: any[] = await srs.query('SELECT COUNT(*) AS n FROM LOG_IP')
    expect(Number(after)).toBe(Number(before))
  })
})
