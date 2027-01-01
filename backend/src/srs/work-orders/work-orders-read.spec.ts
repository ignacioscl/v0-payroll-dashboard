import { BadRequestException, ForbiddenException } from '@nestjs/common'
import { plainToInstance } from 'class-transformer'
import { validateSync } from 'class-validator'

import { validateEnv } from '../../config/env.validation'
import type { SrsContext } from '../auth/srs-auth-context.service'
import { ROL_ACCION_BILLING_DISTRICT, ROL_ACCION_WO_VIEW_PIECEWORK, ROL_ACCION_WO_VIEW_SURVEY_RESPONSE } from '../auth/srs-permission.repository'
import { WorkOrdersContactsQueryDto, buildContactsFilter, parseDealerIds, requireDealerIds } from './dto/work-orders-screen.dto'
import { WorkOrdersReadCore, parseReminders, reminderTime, woTotalAge } from './service/work-orders-read.core'
import { WorkOrdersScreenService } from './service/work-orders-screen.service'
import { WO_ACCESS_LOG_APP, recordWoAccess, woClientIp } from './work-orders-access-log'
import { WO_LIST_REFRESH_SECONDS_DEFAULT, woFilesEnv, woListRefreshSeconds } from './work-orders-env'
import { woHiddenFromInternalPart, woQuickWoPart, woReadableQuery, woUserScopePart } from './work-orders-list-sql'
import {
  woContactsQuery,
  woDetailServicesQuery,
  woLogQuery,
  woReminderCountQuery,
  woReminderSourcesQuery,
  woRepetitionsExistQuery,
  woRepetitionsQuery,
  woServicesAddedCountQuery,
} from './work-orders-read-sql'
import { assertWoReadable, findReadableWo } from './work-orders-readable'
import { WO_VIEW_FLAG_NAMES, WO_VIEW_NONE, WoView, WoViewFlags } from './work-orders-view-by-dealer'
import type { WoViewer } from './work-orders-viewer'

/**
 * Las lecturas de Work Orders además de la lista, sin base (plans/plan-wo-v0-e1-lista, T2 y T3): el alcance de una WO
 * pedida por su id, el SQL de cada lectura, el núcleo y la puerta. Contra la copia local: las integraciones
 * `work-orders-scope-integration`, `work-orders-reads-integration` y `work-orders-view-by-dealer-integration`.
 */

const viewer = (over: Partial<WoViewer> = {}): WoViewer => ({
  idUsuario: 7,
  idRol: 0,
  idCompany: 79,
  isUserDealer: false,
  sessionCompanyIsDealerType: false,
  ownerCompanyIsDealerType: false,
  quickWoDealerIds: [],
  ...over,
})
const adminGeneral = viewer({ idUsuario: 1, idRol: 1 })
const NOW = { today: '2026-12-04', now: '2026-12-04 10:30:00' }
const marks = (sql: string) => (sql.match(/\?/g) ?? []).length
const ALL: WoViewFlags = Object.fromEntries(WO_VIEW_FLAG_NAMES.map((name) => [name, true])) as WoViewFlags
const NO_MAP: WoView = { hasMap: false, fallback: ALL, byDealer: null }

describe('el alcance de una WO pedida por su id (`woReadableQuery`)', () => {
  it('Admin General: la empresa de la sesión y L-048 (que vale para todo interno); ni Quick WO ni alcance por usuario', () => {
    const q = woReadableQuery(adminGeneral, 555)
    expect(q.sql).toContain('WHERE i.id = ? AND i.id_dealer_provider = ?')
    expect(q.sql).toContain('i.not_show_until_approve = 1')
    expect(q.sql).toContain('ia.has_delay_associate_service = 1')
    expect(q.sql).not.toContain('RESTRICTION_DEALER_V2')
    expect(q.sql).not.toContain('ACCESS_SERVICE_USER')
    expect(q.params).toEqual([555, 79])
    expect(marks(q.sql)).toBe(q.params.length)
  })

  it('interno no administrador: además `RESTRICTION_DEALER_V2` (L-046) y, si tiene, Quick WO (L-047)', () => {
    const q = woReadableQuery(viewer({ quickWoDealerIds: [874, 921] }), 555)
    expect(q.sql).toContain('RESTRICTION_DEALER_V2(?, dealer.id)')
    expect(q.sql).toContain('dpto.id_dealer NOT IN (?,?)')
    expect(q.params).toEqual([555, 79, 874, 921, 7, 7])
    expect(marks(q.sql)).toBe(q.params.length)
  })

  it('usuario de dealer: no lleva L-048 ni Quick WO', () => {
    const q = woReadableQuery(viewer({ isUserDealer: true, sessionCompanyIsDealerType: true, quickWoDealerIds: [874] }), 555)
    expect(q.sql).not.toContain('not_show_until_approve')
    expect(q.sql).not.toContain('NOT IN')
    expect(q.sql).toContain('USUARIO_SERVICE_REL')
    expect(q.params).toEqual([555, 79, 7])
  })

  it('no mira el estado: una WO eliminada se lee', () => {
    expect(woReadableQuery(adminGeneral, 555).sql).not.toContain('i.estado')
  })

  it('los pedazos son los mismos que usa el WHERE de la lista (una regla, un lugar)', () => {
    const v = viewer({ quickWoDealerIds: [874] })
    const q = woReadableQuery(v, 555)
    for (const part of [woHiddenFromInternalPart(v), woQuickWoPart(v), woUserScopePart(v)]) {
      expect(part).not.toBeNull()
      expect(q.sql).toContain(part!.sql)
    }
    expect(woHiddenFromInternalPart({ isUserDealer: true })).toBeNull()
    expect(woQuickWoPart(viewer())).toBeNull()
    expect(woUserScopePart(adminGeneral)).toBeNull()
  })

  it('assertWoReadable: sin fila, 403 «Forbidden» (no dice si existe); con fila, su dealer y su auto', async () => {
    const none = { query: jest.fn(async () => []) }
    await expect(assertWoReadable(none, adminGeneral, 555)).rejects.toThrow(new ForbiddenException('Forbidden'))
    const some = { query: jest.fn(async () => [{ id: '555', idDealer: '874', idCar: '9' }]) }
    expect(await assertWoReadable(some, adminGeneral, 555)).toEqual({ id: 555, idDealer: 874, idCar: 9 })
    // Un id que no es un entero positivo ni consulta.
    expect(await findReadableWo(none, adminGeneral, 0)).toBeNull()
    expect(await findReadableWo(none, adminGeneral, 1.5)).toBeNull()
    expect(none.query).toHaveBeenCalledTimes(1)
  })
})

describe('el SQL de cada lectura: un `?` por valor y la empresa de la sesión', () => {
  it('servicios del detalle: orden y tope de legacy, la fecha de la invoice con nombre propio', () => {
    const q = woDetailServicesQuery(555)
    expect(q.params).toEqual([555, 100])
    expect(marks(q.sql)).toBe(2)
    expect(q.sql).toContain('ORDER BY isr.pos, _is.nombre')
    expect(q.sql).toContain('iss.fecha_create AS statement_date')
    expect(q.sql).toContain('IS_INVOICE_ACTIVE(isir.id_statement) = 1')
  })

  it('historial: los 100 más nuevos (uno de más para saber si hay más), devueltos de viejo a nuevo', () => {
    const q = woLogQuery(555, true)
    expect(q.params).toEqual([555, 101])
    expect(q.sql).toContain('ORDER BY log.fecha DESC, log.id DESC')
    expect(q.sql.trim().endsWith('ORDER BY t.fecha, t.id')).toBe(true)
    expect(q.sql).not.toContain('JSON_VALUE')
  })

  it('historial sin «View Piecework»: sin las filas de piecework por empleado, dentro del tope', () => {
    const q = woLogQuery(555, false)
    expect(q.sql).toContain("JSON_VALUE(log.desc_json, '$.kind')")
    expect(q.sql).toContain("JSON_VALUE(log.desc_json, '$.migration')")
    expect(q.params).toEqual([555, 'employee_piecework', '039', 101])
    expect(marks(q.sql)).toBe(4)
  })

  it('contactos: siempre el proveedor de la sesión, activos, del tipo pedido, un renglón por nombre', () => {
    const q = woContactsQuery(adminGeneral, { dealerIds: [874, 921], type: 'advisor', search: null, limit: 200 })
    expect(q.sql).toContain('p.estado = 1')
    expect(q.sql).toContain('p.type_contact = ?')
    expect(q.sql).toContain('p.id_dealer_provider = ?')
    expect(q.sql).toContain('p.id_dealer IN (?,?)')
    expect(q.sql).toContain('GROUP BY p.nombre')
    expect(q.sql).not.toContain('RESTRICTION_DEALER_V2')
    expect(q.params).toEqual([4, 79, 874, 921, 201])
    expect(marks(q.sql)).toBe(q.params.length)
  })

  it('contactos: el texto busca en nombre y teléfono; un no administrador, solo en sus dealers', () => {
    const q = woContactsQuery(viewer(), { dealerIds: [874], type: 'technician', search: "o'b", limit: 10 })
    expect(q.sql).toContain('RESTRICTION_DEALER_V2(?, p.id_dealer) = 1')
    expect(q.sql).toContain('(p.nombre LIKE ? OR p.phone LIKE ?)')
    expect(q.sql).not.toContain("o'b")
    expect(q.params).toEqual([3, 79, 874, 7, "%o'b%", "%o'b%", 11])
    expect(woContactsQuery(adminGeneral, { dealerIds: [874], type: 'salesperson', search: null, limit: 1 }).params[0]).toBe(1)
    expect(() => woContactsQuery(adminGeneral, { dealerIds: [], type: 'salesperson', search: null, limit: 1 })).toThrow('At least one dealer')
  })

  it('servicios agregados: la empresa de la sesión y los dealers por parámetro (legacy pega el csv)', () => {
    const q = woServicesAddedCountQuery(adminGeneral, [874, 921])
    expect(q.sql).toContain('COUNT(DISTINCT isr.id_invoice)')
    expect(q.sql).toContain('i.id_dealer_provider = ?')
    expect(q.sql).toContain('dp.id_dealer IN (?,?)')
    expect(q.params).toEqual([79, 874, 921])
    const internal = woServicesAddedCountQuery(viewer(), [874])
    expect(internal.sql).toContain('RESTRICTION_DEALER_V2(?, dp.id_dealer)')
    expect(internal.params).toEqual([7, 79, 874])
    const dealerSide = woServicesAddedCountQuery(viewer({ sessionCompanyIsDealerType: true }), [874])
    expect(dealerSide.sql).toContain('ACCESS_SERVICE_USER(?, lis.id_service_invoice, NULL, NULL) = 1')
    expect(marks(dealerSide.sql)).toBe(dealerSide.params.length)
  })

  it('recordatorios: los dealers de las filas de rol del usuario, con la empresa de la sesión', () => {
    const q = woReminderSourcesQuery(viewer())
    expect(q.sql).toContain('dr.id_dealer_provider = ?')
    expect(q.sql).toContain('u.receive_notif_reminder_service_created = 1')
    expect(q.params).toEqual([79, 7])
  })

  it('cuenta de un recordatorio: «hoy» por parámetro, día semiabierto, un COUNT', () => {
    const q = woReminderCountQuery(viewer(), 874, 4321, '2026-12-04')
    expect(q.sql).toContain('SELECT COUNT(*) AS n')
    expect(q.sql).toContain('i.fecha_alta >= ? AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY)')
    expect(q.sql).not.toMatch(/CURDATE|CURRENT_DATE|NOW\(\)/i)
    expect(q.params).toEqual([4321, '2026-12-04', '2026-12-04', 79, 874, 7])
    expect(marks(q.sql)).toBe(q.params.length)
  })

  it('repeticiones: «hoy» por parámetro en vez de CURRENT_DATE, empresa en las dos consultas, hasta 100', () => {
    const exists = woRepetitionsExistQuery(79, [874, 921])
    expect(exists.params).toEqual([874, 921, 79, 79])
    const q = woRepetitionsQuery(adminGeneral, [874, 921], '2026-12-04')
    expect(q.sql).toContain('DATEDIFF(?, DATE(i2.fecha_alta)) BETWEEN lis.repetition_interval AND lis.repetition_interval + 6')
    expect(q.sql).not.toMatch(/CURDATE|CURRENT_DATE|NOW\(\)/i)
    expect(q.sql).toContain('ORDER BY i.fecha_alta DESC, i.wo_nro DESC')
    expect(q.params).toEqual(['2026-12-04', 79, 874, 921, 79, 874, 921, 100])
    expect(marks(q.sql)).toBe(q.params.length)
    expect(woRepetitionsQuery(viewer(), [874], '2026-12-04').sql).toContain('RESTRICTION_DEALER_V2(?, dealer.id)')
  })
})

describe('recordatorios: la lista configurada y la hora', () => {
  it('la hora: HH:mm, con o sin cero adelante', () => {
    expect(reminderTime('9:05')).toBe('09:05')
    expect(reminderTime('17:30')).toBe('17:30')
    expect(reminderTime('24:00')).toBeNull()
    expect(reminderTime('9:5')).toBeNull()
    expect(reminderTime('')).toBeNull()
  })

  it('lo que no se entiende se saltea, sin romper', () => {
    // El `name` guardado no se usa (en la base está en nulo): el nombre sale del servicio. El id puede venir como texto.
    expect(parseReminders('[{"time":"9:05","idService":"12","name":null},{"time":"x","idService":1},{"time":"10:00"},null]')).toEqual([{ time: '09:05', idService: 12 }])
    expect(parseReminders('{no json')).toEqual([])
    expect(parseReminders(null)).toEqual([])
    expect(parseReminders('{"a":1}')).toEqual([])
  })
})

describe('«Total age» (D-H, §16 M4)', () => {
  it('Completed con fecha de Done: del alta a Done', () => {
    expect(woTotalAge({ createdAt: '2026-12-01 09:00:00', statusId: 7, statusDate: '2026-12-03', statusTime: '11:30:00' }, NOW)).toMatchObject({ days: 2, hours: 2, minutes: 30, label: '2D 2H 30M' })
  })

  it('Completed sin fecha de Done: nulo, nunca una duración inventada', () => {
    expect(woTotalAge({ createdAt: '2026-12-01 09:00:00', statusId: 7, statusDate: null, statusTime: null }, NOW)).toBeNull()
  })

  it('sin terminar: del alta a ahora (Nueva York, por parámetro)', () => {
    expect(woTotalAge({ createdAt: '2026-12-04 09:00:00', statusId: 6, statusDate: '2026-12-04', statusTime: '09:10:00' }, NOW)).toMatchObject({ hours: 1, minutes: 30 })
  })
})

/** Una base simulada: contesta por el texto de la consulta y anota lo que le piden. */
function fakeDb(answers: Array<[RegExp, unknown[] | (() => unknown[])]>) {
  const calls: Array<{ sql: string; params: unknown[] }> = []
  const db = {
    async query(sql: string, params: unknown[] = []) {
      calls.push({ sql, params })
      for (const [pattern, answer] of answers) {
        if (pattern.test(sql)) return typeof answer === 'function' ? answer() : answer
      }
      return []
    },
  }
  return { db, calls }
}

const READABLE: [RegExp, unknown[]] = [/SELECT i\.id AS id, dpto\.id_dealer AS idDealer/, [{ id: 555, idDealer: 874, idCar: 9 }]]
const WO_ROW = {
  id: 555,
  id_car: 9,
  estado: 1,
  fecha_alta: '2026-12-04 09:00:00',
  full_nro: 'LPB555',
  wo_nro: 555,
  inv_stock_number: 'S1',
  ro: 'R1',
  po: '',
  id_workflow: 6,
  workflow_name: 'In Process',
  workflow_color: '#0a0',
  salesman: 'John',
  dealer_id: 874,
  author_name: 'Ana',
  vin: '1HGCM82633A004352',
  damage: '[[false]]',
  have_image: 2,
  lat: '25.5',
  lng: '-80.1',
}
const SERVICES = [
  { id: 1, id_service: 10, price: '150.50', qty: '2.00', name: 'Wash', statement_nro: 'INV-9', statement_type: 2, sended: '0', statement_date: '2026-12-04 12:00:00', check_number: '778', check_date: '2026-12-05' },
  { id: 2, id_service: 11, price: '20.00', qty: '1.00', name: 'Wax', statement_nro: null, statement_type: null, sended: null, statement_date: null, check_number: null, check_date: null },
]

describe('WorkOrdersReadCore: el detalle', () => {
  const build = () => fakeDb([READABLE, [/FIELD\(i\.id/, [WO_ROW]], [/FROM INVOICE_SERVICE_REL isr/, SERVICES]])

  it('sin acceso a la WO: 403 y no se lee nada más', async () => {
    const { db, calls } = fakeDb([])
    const core = new WorkOrdersReadCore(db as never)
    await expect(core.detail(adminGeneral, NO_MAP, 555, NOW)).rejects.toThrow(new ForbiddenException('Forbidden'))
    await expect(core.log(adminGeneral, 555, { viewPiecework: true }, NOW)).rejects.toThrow(new ForbiddenException('Forbidden'))
    await expect(core.filesAccess(adminGeneral, 555)).rejects.toThrow(new ForbiddenException('Forbidden'))
    expect(calls).toHaveLength(3)
    expect(calls.every((c) => /WHERE i\.id = \? AND i\.id_dealer_provider = \?/.test(c.sql))).toBe(true)
  })

  it('cabecera y servicios: precio unitario (no por cantidad), Sent, tipo, cheque', async () => {
    const { db, calls } = build()
    const detail = await new WorkOrdersReadCore(db as never).detail(adminGeneral, NO_MAP, 555, NOW)
    expect(detail).toMatchObject({
      id: 555,
      fullNro: 'LPB555',
      idDealer: 874,
      idCar: 9,
      vin: '1HGCM82633A004352',
      view: { ro: true, po: true, salesperson: true, price: true },
      ro: 'R1',
      po: null,
      authorName: 'Ana',
      createdAt: '2026-12-04 09:00:00',
      salesperson: { name: 'John', phone: '' },
      statusId: 6,
      statusName: 'In Process',
      stockNumber: 'S1',
      photosCount: 2,
      damage: '[[false]]',
      lat: 25.5,
      lng: -80.1,
    })
    expect(detail.services).toEqual([
      { id: 1, idService: 10, name: 'Wash', price: 150.5, qty: 2, invoiceNumber: 'INV-9', invoiceType: 2, invoiceDate: '2026-12-04 12:00:00', sent: false, checkDate: '2026-12-05', checkNumber: '778' },
      { id: 2, idService: 11, name: 'Wax', price: 20, qty: 1, invoiceNumber: null, invoiceType: null, invoiceDate: null, sent: null, checkDate: null, checkNumber: null },
    ])
    // La consulta de datos repite la empresa (cada consulta lleva su filtro).
    expect(calls[1].params).toEqual([555, 79, 555])
  })

  it('con mapa, respeta las casillas del dealer de la WO: RO, PO, Salesperson y Price', async () => {
    const { db } = build()
    const view: WoView = { hasMap: true, fallback: WO_VIEW_NONE, byDealer: { 874: { ...ALL, viewRo: false, viewSalesman: false, viewPrice: false } } }
    const detail = await new WorkOrdersReadCore(db as never).detail(viewer(), view, 555, NOW)
    expect(detail.view).toEqual({ ro: false, po: true, salesperson: false, price: false })
    expect(detail.ro).toBeNull()
    expect(detail.salesperson).toBeNull()
    expect(detail.services.map((s) => s.price)).toEqual([null, null])
    // El stock se muestra siempre, como legacy.
    expect(detail.stockNumber).toBe('S1')
  })

  it('con mapa y un dealer que no está: nada de eso', async () => {
    const { db } = build()
    const detail = await new WorkOrdersReadCore(db as never).detail(viewer(), { hasMap: true, fallback: WO_VIEW_NONE, byDealer: {} }, 555, NOW)
    expect(detail.view).toEqual({ ro: false, po: false, salesperson: false, price: false })
  })

  it('sin mapa: RO, PO y Salesperson se ven siempre aunque la fila del login los tenga apagados; Price sigue a la casilla', async () => {
    const { db } = build()
    const detail = await new WorkOrdersReadCore(db as never).detail(viewer(), { hasMap: false, fallback: WO_VIEW_NONE, byDealer: null }, 555, NOW)
    expect(detail.view).toEqual({ ro: true, po: true, salesperson: true, price: false })
    expect(detail.ro).toBe('R1')
    expect(detail.services[0].price).toBeNull()
  })
})

describe('WorkOrdersReadCore: el historial', () => {
  const head = (over: Record<string, unknown> = {}) => [{ fecha_alta: '2026-12-01 09:00:00', id_workflow: 6, status_date: null, status_time: null, ...over }]
  const logRow = (id: number, fecha: string, origen: string | null = 'WEB Chrome') => ({ id, desc_cambio: `<b>change ${id}</b>`, fecha, origen, author: 'Ana' })

  it('de viejo a nuevo, con el tiempo desde el movimiento anterior; el primero, sin tiempo', async () => {
    const { db } = fakeDb([READABLE, [/FROM INVOICE i\s+WHERE i\.id = \? AND i\.id_dealer_provider = \?/, head()], [/FROM LOG_CHANGE log/, [logRow(1, '2026-12-01 09:00:00'), logRow(2, '2026-12-01 09:45:00', null), logRow(3, '2026-12-02 10:00:00', 'MOBILE')]]])
    const log = await new WorkOrdersReadCore(db as never).log(adminGeneral, 555, { viewPiecework: true }, NOW)
    expect(log.truncated).toBe(false)
    expect(log.rows.map((r) => [r.id, r.source, r.age?.label ?? null])).toEqual([
      [1, 'WEB', null],
      [2, '', '45 Minutes'],
      [3, 'MOBILE', '1D 15M'],
    ])
    expect(log.rows[0]).toMatchObject({ change: '<b>change 1</b>', author: 'Ana', date: '2026-12-01 09:00:00' })
    // Sin terminar: del alta a ahora.
    expect(log.totalAge).toMatchObject({ days: 3, hours: 1, minutes: 30 })
  })

  it('con más de 100: quedan los 100 más nuevos y avisa', async () => {
    const many = Array.from({ length: 101 }, (_, i) => logRow(i + 1, `2026-12-01 09:${String(i % 60).padStart(2, '0')}:00`))
    const { db } = fakeDb([READABLE, [/FROM LOG_CHANGE log/, many]])
    const log = await new WorkOrdersReadCore(db as never).log(adminGeneral, 555, { viewPiecework: true }, NOW)
    expect(log.truncated).toBe(true)
    expect(log.rows).toHaveLength(100)
    expect(log.rows[0].id).toBe(2)
    expect(log.rows[99].id).toBe(101)
    expect(log.rows[0].age).toBeNull()
  })

  it('el permiso de piecework decide la consulta', async () => {
    const run = async (viewPiecework: boolean) => {
      const { db, calls } = fakeDb([READABLE])
      await new WorkOrdersReadCore(db as never).log(adminGeneral, 555, { viewPiecework }, NOW)
      return calls.find((c) => c.sql.includes('FROM LOG_CHANGE log'))!
    }
    expect((await run(true)).sql).not.toContain('JSON_VALUE')
    expect((await run(false)).params).toEqual([555, 'employee_piecework', '039', 101])
  })

  it('Total age de una Completed: con fecha de Done, alta → Done; sin fecha de Done, nulo', async () => {
    const run = async (over: Record<string, unknown>) => {
      const { db } = fakeDb([READABLE, [/FROM INVOICE i\s+WHERE i\.id = \? AND i\.id_dealer_provider = \?/, head({ id_workflow: 7, ...over })]])
      return (await new WorkOrdersReadCore(db as never).log(adminGeneral, 555, { viewPiecework: true }, NOW)).totalAge
    }
    expect(await run({ status_date: '2026-12-01', status_time: '10:00:00' })).toMatchObject({ hours: 1, minutes: 0, label: '1H' })
    expect(await run({ status_date: null, status_time: null })).toBeNull()
  })
})

describe('WorkOrdersReadCore: archivos, contactos y avisos', () => {
  const env = process.env.NODE_ENV
  afterEach(() => {
    process.env.NODE_ENV = env
  })

  it('files-access: el auto de la WO y el ambiente («test» fuera de producción)', async () => {
    const { db } = fakeDb([READABLE])
    const core = new WorkOrdersReadCore(db as never)
    process.env.NODE_ENV = 'test'
    expect(await core.filesAccess(adminGeneral, 555)).toEqual({ idCar: 9, env: 'test' })
    process.env.NODE_ENV = 'development'
    expect(woFilesEnv()).toBe('test')
    process.env.NODE_ENV = 'production'
    expect(await core.filesAccess(adminGeneral, 555)).toEqual({ idCar: 9, env: 'production' })
  })

  it('contactos: id y nombre, y avisa si se cortó', async () => {
    const { db } = fakeDb([[/FROM PHONE p/, [{ id: '5', name: 'Ann' }, { id: 6, name: 'Bob' }, { id: 7, name: 'Cy' }]]])
    const core = new WorkOrdersReadCore(db as never)
    expect(await core.contacts(adminGeneral, { dealerIds: [874], type: 'salesperson', search: null, limit: 2 })).toEqual({
      results: [
        { id: 5, label: 'Ann' },
        { id: 6, label: 'Bob' },
      ],
      truncated: true,
    })
  })

  it('avisos: sin «notify» en la empresa no cuenta servicios agregados (nulo) y no consulta', async () => {
    const { db, calls } = fakeDb([])
    const notices = await new WorkOrdersReadCore(db as never).notices(adminGeneral, [874], { companyHasNotify: false }, NOW)
    expect(notices).toEqual({ servicesAdded: null, reminders: [], repetitions: [] })
    expect(calls.some((c) => c.sql.includes('COUNT(DISTINCT isr.id_invoice)'))).toBe(false)
  })

  it('avisos: cada lectura por su cuenta; una que falla no rompe las otras', async () => {
    const { db } = fakeDb([
      [
        /COUNT\(DISTINCT isr\.id_invoice\)/,
        () => {
          throw new Error('boom')
        },
      ],
      [/SELECT EXISTS/, [{ tiene: 1 }]],
      [/GET_SERVICES_NAMES_BY_WO/, [{ id: 9, full_nro: 'LPB9', fecha_alta: '2026-11-30 08:00:00', vin: 'VIN9', car_year: 2020, car_color: '', make_name: 'Honda', model_name: 'Civic', invoice_services_names: 'Wash|c|10|||0|1.00' }]],
    ])
    const core = new WorkOrdersReadCore(db as never)
    ;(core as unknown as { logger: { error: jest.Mock } }).logger = { error: jest.fn() }
    const notices = await core.notices(adminGeneral, [874], { companyHasNotify: true }, NOW)
    expect(notices.servicesAdded).toBeNull()
    expect(notices.reminders).toEqual([])
    expect(notices.repetitions).toEqual([
      { id: 9, fullNro: 'LPB9', createdAt: '2026-11-30 08:00:00', vin: 'VIN9', carYear: 2020, carMake: 'Honda', carModel: 'Civic', carColor: null, services: [expect.objectContaining({ name: 'Wash', idService: 10, qty: 1 })] },
    ])
    expect((core as unknown as { logger: { error: jest.Mock } }).logger.error).toHaveBeenCalledTimes(1)
  })

  it('repeticiones: si ningún servicio de esos dealers repite, no busca', async () => {
    const { db, calls } = fakeDb([[/SELECT EXISTS/, [{ tiene: 0 }]]])
    expect(await new WorkOrdersReadCore(db as never).repetitions(adminGeneral, [874], NOW)).toEqual([])
    expect(calls).toHaveLength(1)
  })

  it('recordatorios: cuenta solo los que ya pasaron su hora (Nueva York); con dos relaciones vigentes vale la primera', async () => {
    const { db, calls } = fakeDb([
      [
        /FROM DEALER_REL dr/,
        [
          { id_dealer: 874, dealer_name: 'Dealer A', reminders: '[{"time":"09:00","idService":"10","name":null},{"time":"10:30","idService":11,"name":"stored"},{"time":"18:00","idService":12,"name":null}]' },
          { id_dealer: 874, dealer_name: 'Dealer A', reminders: '[{"time":"08:00","idService":99,"name":"Second relation"}]' },
          { id_dealer: 921, dealer_name: 'Dealer B', reminders: null },
        ],
      ],
      // El servicio 12 ya no está: sin nombre.
      [/FROM INVOICE_SERVICE _is\s+INNER JOIN DEPARTMENT d ON d\.id = _is\.id_department\s+WHERE _is\.id IN/, [{ id: 10, name: 'Dealer A - Detail - Wash' }, { id: '11', name: 'Dealer A - Detail - Wax' }]],
      [/SELECT COUNT\(\*\) AS n/, [{ n: '0' }]],
    ])
    const reminders = await new WorkOrdersReadCore(db as never).reminders(viewer(), NOW)
    expect(reminders).toEqual([
      { idDealer: 874, dealerName: 'Dealer A', idService: 10, name: 'Dealer A - Detail - Wash', time: '09:00', count: 0 },
      // 10:30 no es anterior a las 10:30: todavía no. El nombre es el del servicio, no el guardado en la lista.
      { idDealer: 874, dealerName: 'Dealer A', idService: 11, name: 'Dealer A - Detail - Wax', time: '10:30', count: null },
      { idDealer: 874, dealerName: 'Dealer A', idService: 12, name: '', time: '18:00', count: null },
    ])
    const counts = calls.filter((c) => c.sql.includes('SELECT COUNT(*) AS n'))
    expect(counts).toHaveLength(1)
    expect(counts[0].params).toEqual([10, '2026-12-04', '2026-12-04', 79, 874, 7])
    // Los nombres: los servicios configurados, de la empresa de la sesión.
    const names = calls.find((c) => /WHERE _is\.id IN/.test(c.sql))!
    expect(names.params).toEqual([10, 11, 12, 79])
    expect(marks(names.sql)).toBe(4)
  })

  it('recordatorios: sin ninguno configurado no pide nombres ni cuentas', async () => {
    const { db, calls } = fakeDb([[/FROM DEALER_REL dr/, [{ id_dealer: 874, dealer_name: 'Dealer A', reminders: '[]' }]]])
    expect(await new WorkOrdersReadCore(db as never).reminders(viewer(), NOW)).toEqual([])
    expect(calls).toHaveLength(1)
  })
})

describe('el registro de acceso (§17 G1, §18)', () => {
  it('la IP: IPv4 o IPv6 válida, de un texto solo; cortada a 32', () => {
    expect(woClientIp('203.0.113.7')).toBe('203.0.113.7')
    expect(woClientIp(' 2001:db8::1 ')).toBe('2001:db8::1')
    const long = '2001:0db8:85a3:0000:0000:8a2e:0370:7334'
    expect(long).toHaveLength(39)
    expect(woClientIp(long)).toBe(long.slice(0, 32))
    for (const bad of [undefined, null, '', 'unknown', '203.0.113.7, 10.0.0.1', '999.1.1.1', "1.1.1.1' OR 1=1", ['203.0.113.7'], 5]) {
      expect({ bad, ip: woClientIp(bad) }).toEqual({ bad, ip: null })
    }
  })

  function runner(existing: boolean, failOn?: 'select' | 'insert') {
    const calls: Array<{ sql: string; params: unknown[] }> = []
    return {
      calls,
      db: {
        async query(sql: string, params: unknown[] = []) {
          calls.push({ sql, params })
          if (sql.startsWith('SELECT')) {
            if (failOn === 'select') throw new Error('SELECT command denied')
            return existing ? [{ id: 1 }] : []
          }
          if (failOn === 'insert') throw new Error("Duplicate entry '7-203.0.113.7-PRO' for key 'id_usuario'")
          return { insertId: 9, affectedRows: 1 }
        },
      },
    }
  }

  it('primero pregunta y, si no está, inserta con app = PRO; la fecha la pone la base', async () => {
    const r = runner(false)
    expect(await recordWoAccess(r.db, 7, '203.0.113.7')).toBe('inserted')
    expect(r.calls).toEqual([
      { sql: 'SELECT id FROM LOG_IP WHERE id_usuario = ? AND ip = ? AND app = ? LIMIT 1', params: [7, '203.0.113.7', 'PRO'] },
      { sql: 'INSERT INTO LOG_IP (id_usuario, ip, app) VALUES (?, ?, ?)', params: [7, '203.0.113.7', 'PRO'] },
    ])
    expect(WO_ACCESS_LOG_APP).toBe('PRO')
  })

  it('si la fila ya está, no hace nada (se conserva la primera fecha)', async () => {
    const r = runner(true)
    expect(await recordWoAccess(r.db, 7, '203.0.113.7')).toBe('exists')
    expect(r.calls).toHaveLength(1)
  })

  it('sin IP válida no registra ni consulta', async () => {
    const r = runner(false)
    expect(await recordWoAccess(r.db, 7, undefined)).toBe('no-ip')
    expect(await recordWoAccess(r.db, 7, 'not-an-ip')).toBe('no-ip')
    expect(r.calls).toHaveLength(0)
  })

  function screen(db: unknown, over: { access?: 'forbidden' } = {}) {
    const access = {
      assertScreenAccess: jest.fn(async () => {
        if (over.access === 'forbidden') throw new ForbiddenException('Forbidden')
        return { idCompany: 79 }
      }),
    }
    const service = new WorkOrdersScreenService(db as never, access as never, { userHasRolAccion: jest.fn(async () => true) } as never, {} as never)
    const logger = { error: jest.fn() }
    ;(service as unknown as { logger: typeof logger }).logger = logger
    return { service, access, logger }
  }
  const ctx: SrsContext = { idUsuario: 7, idUsuarioRolrel: 79, idRol: 1, idDealerProvider: 232, isUserDealer: false, isActive: true }

  it.each(['select', 'insert'] as const)('un error de la base en el %s va al log y no se propaga', async (failOn) => {
    const r = runner(false, failOn)
    const t = screen(r.db)
    await expect(t.service.accessLog(ctx, '203.0.113.7')).resolves.toBeUndefined()
    expect(t.logger.error).toHaveBeenCalledTimes(1)
    expect(String(t.logger.error.mock.calls[0][0])).toContain('user 7')
  })

  it('el camino normal no deja nada en el log; sin IP tampoco', async () => {
    const r = runner(false)
    const t = screen(r.db)
    await t.service.accessLog(ctx, '203.0.113.7')
    await t.service.accessLog(ctx, undefined)
    expect(t.logger.error).not.toHaveBeenCalled()
    expect(r.calls.filter((c) => c.sql.startsWith('INSERT'))).toHaveLength(1)
    // El usuario es el de la sesión, nunca un dato del pedido.
    expect(r.calls[1].params[0]).toBe(7)
  })

  it('quien no puede ver la pantalla recibe su 403 y no se registra nada', async () => {
    const r = runner(false)
    const t = screen(r.db, { access: 'forbidden' })
    await expect(t.service.accessLog(ctx, '203.0.113.7')).rejects.toBeInstanceOf(ForbiddenException)
    expect(r.calls).toHaveLength(0)
  })
})

describe('WorkOrdersScreenService: la puerta y `/config`', () => {
  const ctx: SrsContext = { idUsuario: 1, idUsuarioRolrel: 79, idRol: 1, idDealerProvider: 232, isUserDealer: false, isActive: true }
  const saved = { refresh: process.env.WO_LIST_REFRESH_SECONDS, alt: process.env.WO_STATUS_ALT_NAMES_COMPANIES, row: process.env.WO_PROMISE_ROW_HIGHLIGHT_COMPANIES }

  afterEach(() => {
    const restore = (name: string, value: string | undefined) => {
      if (value === undefined) delete process.env[name]
      else process.env[name] = value
    }
    restore('WO_LIST_REFRESH_SECONDS', saved.refresh)
    restore('WO_STATUS_ALT_NAMES_COMPANIES', saved.alt)
    restore('WO_PROMISE_ROW_HIGHLIGHT_COMPANIES', saved.row)
  })

  function build(over: { access?: 'forbidden'; permissions?: Record<number, boolean>; company?: Record<string, unknown> } = {}) {
    const access = {
      assertScreenAccess: jest.fn(async () => {
        if (over.access === 'forbidden') throw new ForbiddenException('Forbidden')
        return { idCompany: 79 }
      }),
    }
    const permissions = { userHasRolAccion: jest.fn(async (_ctx: SrsContext, id: number) => over.permissions?.[id] ?? true) }
    const core = {
      detail: jest.fn(async () => ({ id: 555 })),
      log: jest.fn(async () => ({ rows: [], truncated: false, totalAge: null })),
      filesAccess: jest.fn(async () => ({ idCar: 9, env: 'test' })),
      contacts: jest.fn(async () => ({ results: [], truncated: false })),
      notices: jest.fn(async () => ({ servicesAdded: null, reminders: [], repetitions: [] })),
    }
    const calls: string[] = []
    const srs = {
      async query(sql: string) {
        calls.push(sql)
        if (sql.includes('has_final_inspect')) return [over.company ?? { finalInspect: 1, internalInspect: 0, notify: 1 }]
        if (sql.includes('FROM USUARIO_ROL_REL rr')) return []
        return [{ parentType: 2 }]
      },
    }
    const service = new WorkOrdersScreenService(srs as never, access as never, permissions as never, core as never)
    return { service, access, permissions, core, calls }
  }

  it('cada lectura pasa primero por la puerta: sin acceso no llega al núcleo', async () => {
    const t = build({ access: 'forbidden' })
    await expect(t.service.config(ctx, {})).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.detail(ctx, 555)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.log(ctx, 555)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.filesAccess(ctx, 555)).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.contacts(ctx, { dealerIds: '874', type: 'salesperson' })).rejects.toBeInstanceOf(ForbiddenException)
    await expect(t.service.notices(ctx, { dealerIds: '874' })).rejects.toBeInstanceOf(ForbiddenException)
    expect(t.access.assertScreenAccess).toHaveBeenCalledTimes(6)
    for (const fn of Object.values(t.core)) expect(fn).not.toHaveBeenCalled()
    expect(t.calls).toEqual([])
  })

  it('/config: la forma exacta que espera el front, para el Admin General', async () => {
    delete process.env.WO_LIST_REFRESH_SECONDS
    delete process.env.WO_STATUS_ALT_NAMES_COMPANIES
    delete process.env.WO_PROMISE_ROW_HIGHLIGHT_COMPANIES
    const t = build({ permissions: { [ROL_ACCION_BILLING_DISTRICT]: true, [ROL_ACCION_WO_VIEW_SURVEY_RESPONSE]: false } })
    const config = await t.service.config(ctx, { dealerIds: '874,921' })
    expect(config).toEqual({
      refreshSeconds: 300,
      company: { hasFinalInspect: true, hasInternalInspect: false, hasNotify: true, altStatusNames: false, promiseRowHighlight: false },
      permissions: { districtFilter: true, surveyFilters: false },
      view: {
        hasMap: false,
        fallback: { ...ALL, viewTag: false, hasQtyOwnColumn: false },
        byDealer: null,
      },
    })
    expect(Object.keys(config.view.fallback).sort()).toEqual([...WO_VIEW_FLAG_NAMES].sort())
    // No escribe nada.
    expect(t.calls.some((sql) => /^\s*(INSERT|UPDATE|DELETE)/i.test(sql))).toBe(false)
  })

  it('/config: las listas de empresas se comparan con la empresa de la sesión (la de la puerta), y el refresco sale del entorno', async () => {
    process.env.WO_LIST_REFRESH_SECONDS = '120'
    process.env.WO_STATUS_ALT_NAMES_COMPANIES = '79'
    process.env.WO_PROMISE_ROW_HIGHLIGHT_COMPANIES = '232'
    const config = await build().service.config(ctx, {})
    expect(config.refreshSeconds).toBe(120)
    // 232 es la empresa del contexto general, no la de la sesión de Work Orders (79).
    expect(config.company).toMatchObject({ altStatusNames: true, promiseRowHighlight: false })
  })

  it('el detalle y el historial reciben quién mira con la empresa de la puerta; el historial, el permiso de piecework', async () => {
    const t = build({ permissions: { [ROL_ACCION_WO_VIEW_PIECEWORK]: false } })
    await t.service.detail(ctx, 555)
    await t.service.log(ctx, 555)
    const detailCall = (t.core.detail.mock.calls as unknown as Array<[WoViewer, WoView, number]>)[0]
    expect(detailCall[0].idCompany).toBe(79)
    expect(detailCall[1].hasMap).toBe(false)
    expect(detailCall[2]).toBe(555)
    expect((t.core.log.mock.calls as unknown as Array<[WoViewer, number, { viewPiecework: boolean }]>)[0].slice(1)).toEqual([555, { viewPiecework: false }])
    expect(ROL_ACCION_WO_VIEW_PIECEWORK).toBe(12)
  })

  it('avisos y contactos: sin dealer elegido, 400 después de la puerta y sin consultar', async () => {
    const t = build()
    await expect(t.service.notices(ctx, {})).rejects.toThrow(new BadRequestException('Select at least one dealer'))
    await expect(t.service.contacts(ctx, { type: 'advisor' })).rejects.toThrow(new BadRequestException('Select at least one dealer'))
    expect(t.core.notices).not.toHaveBeenCalled()
    expect(t.core.contacts).not.toHaveBeenCalled()
  })

  it('avisos: la bandera «notify» de la empresa llega al núcleo', async () => {
    const t = build({ company: { finalInspect: 0, internalInspect: 0, notify: 0 } })
    await t.service.notices(ctx, { dealerIds: '874, 921' })
    expect((t.core.notices.mock.calls as unknown as Array<[WoViewer, number[], unknown]>)[0].slice(1)).toEqual([[874, 921], { companyHasNotify: false }])
  })
})

describe('lo que piden las lecturas', () => {
  const parse = (plain: Record<string, unknown>) => {
    const dto = plainToInstance(WorkOrdersContactsQueryDto, plain)
    return { dto, errors: validateSync(dto, { whitelist: true }).map((e) => e.property) }
  }

  it('contactos: tipo de una lista cerrada, texto acotado, tope', () => {
    expect(parse({ dealerIds: '874', type: 'salesperson' }).errors).toEqual([])
    expect(parse({ dealerIds: '874', type: 'inspector' }).errors).toEqual(['type'])
    expect(parse({ dealerIds: '874' }).errors).toEqual(['type'])
    expect(parse({ dealerIds: '874', type: 'advisor', search: 'x'.repeat(65) }).errors).toEqual(['search'])
    expect(parse({ dealerIds: '874', type: 'advisor', limit: '500' }).errors).toEqual(['limit'])
    const { dto } = parse({ dealerIds: ' 874, 921,874,x ', type: 'technician', search: '  ann ', limit: '20' })
    expect(buildContactsFilter(dto)).toEqual({ dealerIds: [874, 921], type: 'technician', search: 'ann', limit: 20 })
    expect(buildContactsFilter(parse({ dealerIds: '874', type: 'advisor' }).dto)).toMatchObject({ search: null, limit: 200 })
  })

  it('los dealers: enteros positivos, sin repetidos; sin ninguno, 400 donde hacen falta', () => {
    expect(parseDealerIds({ dealerIds: '874,0,-3,abc,921,874' })).toEqual([874, 921])
    expect(parseDealerIds({})).toEqual([])
    expect(() => requireDealerIds({ dealerIds: ' ' })).toThrow(new BadRequestException('Select at least one dealer'))
  })
})

describe('WO_LIST_REFRESH_SECONDS', () => {
  const saved = process.env.WO_LIST_REFRESH_SECONDS
  const REQUIRED = { PORT: '3020', DB_HOST: '127.0.0.1', DB_PORT: '3307', DB_USERNAME: 'u', DB_PASSWORD: 'p', DB_DATABASE: 'srs', JWT_SECRET: 'x'.repeat(40) }

  afterEach(() => {
    if (saved === undefined) delete process.env.WO_LIST_REFRESH_SECONDS
    else process.env.WO_LIST_REFRESH_SECONDS = saved
  })

  it('sin la línea: 300; con la línea, ese valor', () => {
    delete process.env.WO_LIST_REFRESH_SECONDS
    expect(woListRefreshSeconds()).toBe(WO_LIST_REFRESH_SECONDS_DEFAULT)
    expect(WO_LIST_REFRESH_SECONDS_DEFAULT).toBe(300)
    process.env.WO_LIST_REFRESH_SECONDS = '60'
    expect(woListRefreshSeconds()).toBe(60)
    process.env.WO_LIST_REFRESH_SECONDS = ''
    expect(woListRefreshSeconds()).toBe(300)
  })

  it('mal escrita, el arranque no pasa (y la lectura tampoco)', () => {
    expect(() => validateEnv({ ...REQUIRED })).not.toThrow()
    expect(() => validateEnv({ ...REQUIRED, WO_LIST_REFRESH_SECONDS: '300' })).not.toThrow()
    for (const bad of ['abc', '5', '1.5', '100000']) {
      expect(() => validateEnv({ ...REQUIRED, WO_LIST_REFRESH_SECONDS: bad })).toThrow()
      process.env.WO_LIST_REFRESH_SECONDS = bad
      expect(() => woListRefreshSeconds()).toThrow('WO_LIST_REFRESH_SECONDS')
    }
  })
})
