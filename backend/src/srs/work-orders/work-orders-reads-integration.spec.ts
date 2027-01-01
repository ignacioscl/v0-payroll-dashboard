/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Las lecturas de Work Orders además de la lista, contra legacy, sobre la copia local (plans/plan-wo-v0-e1-lista, T3 y
 * C12). **Solo lee.** Cada lectura del núcleo de Nest se compara con **el SQL de legacy escrito acá aparte** (copiado de
 * `plans/plan-wo-v0-e1-lista/hechos/02-detalle-modales-avisos.md`, con los valores pegados al texto como hace PHP); no
 * comparte nada con `work-orders-read-sql.ts`. Las WO, los usuarios, las empresas y las fechas se buscan por condición.
 *
 * - Detalle: cabecera y tabla SERVICES/INVOICES (H2 §1.2 y §1.3).
 * - Historial: filas, orden, tope, piecework por empleado y tiempos (H2 §2.1); los tiempos, contra `date_diff` de PHP.
 * - Avisos: servicios agregados, Service Reminders y repeticiones (H2 §8.2 a §8.4).
 * - C12: un interno con casillas distintas por dealer, sobre el núcleo de la lista: celdas vacías, resumen y filtro (§16 M7).
 *
 * Diferencias a propósito (cualquier otra hace fallar la prueba):
 * - D-H: con más de 100 movimientos legacy trae los 100 primeros; Nest, los 100 más nuevos.
 * - D-H / M4: «Total age» de una Completed: legacy da cero («Now»); Nest, del alta a la fecha de Done, o nulo sin fecha.
 * - D-E: «hoy» es un parámetro; acá las dos consultas reciben el mismo día.
 * - D-F: día semiabierto en la cuenta de un recordatorio (legacy deja entrar la WO de las 00:00:00 del día siguiente).
 * - Recordatorios: legacy repite los de un dealer si el usuario tiene dos filas de rol en él; Nest los da una vez.
 */
import 'dotenv/config'
import { execFileSync } from 'child_process'
import { ConfigModule } from '@nestjs/config'
import { Test, TestingModule } from '@nestjs/testing'
import { TypeOrmModule } from '@nestjs/typeorm'
import { DataSource } from 'typeorm'
import { addTransactionalDataSource, initializeTransactionalContext } from 'typeorm-transactional'

import configuration from 'src/configuration'
import { LoggerSystemModule } from 'src/commons/logs/logger.system.module'
import { dataSourceOptions } from 'src/typeorm.config'
import { SRS_CONNECTION, srsDataSourceOptions } from 'src/srs/srs.datasource'
import { SrsAuthContextService } from 'src/srs/auth/srs-auth-context.service'
import { localCopy } from 'src/testing/local-copy'
import { WorkOrdersListCore } from './service/work-orders-list.core'
import { WorkOrdersReadCore } from './service/work-orders-read.core'
import { SrsWorkOrdersModule } from './srs-work-orders.module'
import { EMPTY_WORK_ORDERS_FILTER, WorkOrdersFilter } from './work-orders-list-sql'
import { woListViewOf } from './work-orders-open'
import type { WoNow } from './work-orders-time'
import { WO_VIEW_FLAG_NAMES, WoView, WoViewFlags, loadWoView, woViewFlagsFor } from './work-orders-view-by-dealer'
import { WoViewer, loadWoViewer } from './work-orders-viewer'

localCopy()

const ALL: WoViewFlags = Object.fromEntries(WO_VIEW_FLAG_NAMES.map((name) => [name, true])) as WoViewFlags
const SEES_ALL: WoView = { hasMap: false, fallback: ALL, byDealer: null }
const SELECTABLE_PROVIDER = `c.estado = 1 AND c.tipo_empresa = 1 AND COALESCE((SELECT p.type FROM CONTRATISTA p WHERE p.id = c.id_empresa), c.type) = 2`
const num = (v: unknown): number | null => (v === null || v === undefined || v === '' ? null : Number(v))
const text = (v: unknown): string | null => (v === null || v === undefined || String(v) === '' ? null : String(v))

/** `date_diff` de PHP para pares de fechas, en el contenedor de legacy: [años, meses, días, horas, minutos]. */
function phpDateDiff(pairs: Array<[string, string]>): number[][] {
  if (pairs.length === 0) return []
  const code = 'foreach (json_decode($argv[1]) as $p) { $i = date_diff(date_create($p[0]), date_create($p[1])); $out[] = [$i->y, $i->m, $i->d, $i->h, $i->i]; } echo json_encode($out);'
  return JSON.parse(execFileSync('docker', ['exec', 'php-dev-apache', 'php', '-r', code, JSON.stringify(pairs)], { timeout: 60_000 }).toString())
}

describe('Work Orders — detalle, historial y avisos contra legacy, y C12, sobre la copia local (solo lee)', () => {
  jest.setTimeout(900_000)
  let moduleRef: TestingModule
  let srs: DataSource
  let core: WorkOrdersReadCore
  let listCore: WorkOrdersListCore
  let auth: SrsAuthContextService

  let company: number
  let general: WoViewer
  let today: string

  const one = async <T = Record<string, any>>(sql: string, params: unknown[], missing: string): Promise<T> => {
    const rows: T[] = await srs.query(sql, params)
    if (!rows.length) throw new Error(`La copia local no tiene ${missing}`)
    return rows[0]
  }
  const generalOf = (idCompany: number): WoViewer => ({ ...general, idCompany })
  const userViewer = async (idUsuario: number, idCompany: number): Promise<WoViewer> => loadWoViewer(srs, await auth.resolveContext(idUsuario, null), idCompany)

  /** «Hoy» para una empresa: el último día de la copia con movimiento de verdad (D-E: no el reloj). */
  const todayOf = async (idCompany: number): Promise<string> =>
    String(
      (
        await one(
          `SELECT DATE(i.fecha_alta) AS day FROM INVOICE i WHERE i.id_dealer_provider = ? AND i.estado = 1
            GROUP BY DATE(i.fecha_alta) HAVING COUNT(*) >= 20 ORDER BY day DESC LIMIT 1`,
          [idCompany],
          `un día con al menos 20 WO de la empresa ${idCompany}`,
        )
      ).day,
    ).slice(0, 10)

  beforeAll(async () => {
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
    srs = moduleRef.get(`${SRS_CONNECTION}DataSource`) as DataSource
    core = moduleRef.get(WorkOrdersReadCore)
    listCore = moduleRef.get(WorkOrdersListCore)
    auth = moduleRef.get(SrsAuthContextService)

    const adminGeneral = Number((await one('SELECT u.id_usuario AS id FROM usuarios u WHERE u.id_rol = 1 AND u.estado = 1 AND u.is_inactive = 0 ORDER BY u.id_usuario LIMIT 1', [], 'un Admin General activo')).id)
    company = Number(
      (
        await one(
          `SELECT c.id AS id FROM CONTRATISTA c
             JOIN INVOICE i ON i.id_dealer_provider = c.id AND i.estado = 1 AND i.id > (SELECT MAX(id) - 200000 FROM INVOICE)
            WHERE ${SELECTABLE_PROVIDER} GROUP BY c.id ORDER BY COUNT(*) DESC, c.id LIMIT 1`,
          [],
          'una empresa proveedora elegible con WO recientes',
        )
      ).id,
    )
    general = await loadWoViewer(srs, { idUsuario: adminGeneral, idRol: 1, isUserDealer: false }, company)
    today = await todayOf(company)
  })

  afterAll(async () => {
    await moduleRef?.close()
  })

  // ── Detalle ──────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `InvoiceDao::loadServices` (`InvoiceDao.php:741-780`), tal cual, con el id pegado. De las columnas repetidas vale la última. */
  const legacyServices = (id: number): Promise<Array<Record<string, any>>> =>
    srs.query(
      `SELECT isr.id, isr.id_invoice, isr.id_service_invoice, isr.price, isr.piecework piecework_rel, isr.qty, isr.pos, isr.comentario
            , isr.id_usuario_add_service,isr.fecha_add_service, isr.is_readed
            , _is.nombre, _is.price price_original, _is.piecework, _is.approve_required, _is.id_survey
            , _is.id_department id_dpto_is, d.nombre dpto_is_nombre
            , isir.id isir_id, iss.id id_statement, isir.id_invoice, isir.id_invoice_service, isir.fecha_create, isir.pagado
            , iss.id_department, iss.id_invoice_service iss_id_invoice_service, iss.full_nro, iss.statement_type, iss.sended, iss.fecha_create, iss.fecha_desde, iss.fecha_hasta
            , CASE WHEN b.check_number IS NULL THEN b2.check_number ELSE b.check_number END check_number
            , CASE WHEN b.amount IS NULL THEN b2.amount ELSE b.amount END check_amount
            , CASE WHEN b.fecha IS NULL THEN b2.fecha ELSE b.fecha END check_fecha
            , usr_add_serv.nombre usuario_add_serv
         FROM INVOICE_SERVICE_REL isr
         INNER JOIN INVOICE_SERVICE _is ON _is.id=isr.id_service_invoice
         INNER JOIN DEPARTMENT d ON d.id=_is.id_department
         LEFT JOIN INVOICE_STATEMENT_INV_REL isir ON isir.id_invoice=isr.id_invoice AND isir.id_invoice_service=isr.id_service_invoice AND IS_INVOICE_ACTIVE(isir.id_statement)=1
         LEFT JOIN INVOICE_STATEMENT iss ON iss.id=isir.id_statement AND iss.estado=1
         LEFT JOIN BILLING_WO_REL bwr ON bwr.id_statement_inv_rel=isir.id  AND IS_BILLING_ACTIVE(bwr.id_billing)=1
         LEFT JOIN BILLING b ON b.id=bwr.id_billing AND IS_BILLING_ACTIVE(bwr.id_billing)=1
         LEFT JOIN BILLING_WO_REL bwr_inv ON bwr_inv.id_statement=isir.id_statement AND IS_BILLING_ACTIVE(bwr_inv.id_billing)=1
         LEFT JOIN BILLING b2 ON b2.id=bwr_inv.id_billing AND IS_BILLING_ACTIVE(bwr_inv.id_billing)=1
         LEFT JOIN usuarios usr_add_serv ON usr_add_serv.id_usuario=isr.id_usuario_add_service
         WHERE 1 AND isr.id_invoice=${id}
         ORDER BY isr.pos, _is.nombre
         LIMIT 0,100`,
    )

  /** La cabecera, leída de la base aparte (lo que legacy toma de la fila: `detail.js:29-71`). */
  const legacyHeader = (id: number) =>
    one(
      `SELECT i.id, i.full_nro, i.estado, i.id_car, i.ro, i.po, i.stock_number, i.salesman, i.damage, i.have_image, i.have_wo_image, i.lat, i.lng,
              DATE_FORMAT(i.fecha_alta, '%Y-%m-%d %H:%i:%s') AS fecha_alta, DATE_FORMAT(i.promise_datetime, '%Y-%m-%d %H:%i:%s') AS promise_datetime,
              i.id_workflow, w.descripcion AS status_name, w.color AS status_color, u.nombre AS author, GET_EMPLOYEES_BY_WO(i.id) AS employees,
              pho.nombre AS phone_name, pho.phone AS phone_number, i.id_phone, d.id_dealer AS dealer, c.vin, c.lat AS car_lat, c.lng AS car_lng
         FROM INVOICE i
         JOIN WORKFLOW w ON w.id = i.id_workflow
         JOIN usuarios u ON u.id_usuario = i.id_author
         JOIN DEPARTMENT d ON d.id = i.id_department
         JOIN CAR c ON c.id = i.id_car
         LEFT JOIN PHONE pho ON pho.id = i.id_phone
        WHERE i.id = ?`,
      [id],
      `la WO ${id}`,
    )

  const visibleWo = (extra: string, missing: string, params: unknown[] = []) =>
    one(
      `SELECT i.id AS id FROM INVOICE i LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
        WHERE i.id_dealer_provider = ? AND (i.approved IS NULL OR i.approved = 1)
          AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
          AND ${extra}
        ORDER BY i.id DESC LIMIT 1`,
      [company, ...params],
      missing,
    ).then((r) => Number(r.id))

  /** Lo mismo, en cualquier empresa proveedora elegible (para lo que la empresa principal no tiene), entre las WO recientes. */
  const anyVisibleWo = async (extra: string, missing: string): Promise<{ id: number; viewer: WoViewer }> => {
    const row = await one(
      `SELECT i.id AS id, i.id_dealer_provider AS company
         FROM INVOICE i
         JOIN CONTRATISTA c ON c.id = i.id_dealer_provider AND ${SELECTABLE_PROVIDER}
         LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
        WHERE i.id > (SELECT MAX(id) - 800000 FROM INVOICE) AND (i.approved IS NULL OR i.approved = 1)
          AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
          AND ${extra}
        ORDER BY i.id DESC LIMIT 1`,
      [],
      missing,
    )
    return { id: Number(row.id), viewer: generalOf(Number(row.company)) }
  }

  const compareDetail = async (id: number, viewer: WoViewer = general) => {
    const detail = await core.detail(viewer, SEES_ALL, id)
    const h = await legacyHeader(id)
    const mask = (p: unknown) => (text(p) === null ? '' : `(${String(p).slice(0, 3)}) ${String(p).slice(3, 6)}-${String(p).slice(6, 10)}`)
    expect({
      id: detail.id,
      fullNro: detail.fullNro,
      deleted: detail.deleted,
      idDealer: detail.idDealer,
      idCar: detail.idCar,
      vin: detail.vin,
      ro: detail.ro,
      po: detail.po,
      authorName: detail.authorName,
      createdAt: detail.createdAt,
      employees: detail.employees,
      salesperson: detail.salesperson,
      statusId: detail.statusId,
      statusName: detail.statusName,
      statusColor: detail.statusColor,
      promiseAt: detail.promiseAt,
      stockNumber: detail.stockNumber,
      photosCount: detail.photosCount,
      attachmentsCount: detail.attachmentsCount,
      damage: detail.damage,
      lat: detail.lat,
      lng: detail.lng,
      carLat: detail.carLat,
      carLng: detail.carLng,
    }).toEqual({
      id,
      fullNro: String(h.full_nro),
      deleted: Number(h.estado) === 0,
      idDealer: Number(h.dealer),
      idCar: Number(h.id_car),
      vin: String(h.vin),
      ro: text(h.ro),
      po: text(h.po),
      authorName: String(h.author),
      createdAt: String(h.fecha_alta),
      employees: text(h.employees),
      salesperson: Number(h.id_phone) > 0 ? { name: String(h.phone_name ?? ''), phone: mask(h.phone_number) } : text(h.salesman) !== null ? { name: String(h.salesman), phone: '' } : null,
      statusId: Number(h.id_workflow),
      statusName: String(h.status_name),
      statusColor: text(h.status_color),
      promiseAt: text(h.promise_datetime),
      stockNumber: text(h.stock_number),
      photosCount: Number(h.have_image),
      attachmentsCount: Number(h.have_wo_image),
      damage: text(h.damage),
      lat: num(h.lat),
      lng: num(h.lng),
      carLat: num(h.car_lat),
      carLng: num(h.car_lng),
    })
    expect(detail.view).toEqual({ ro: true, po: true, salesperson: true, price: true })

    const legacy = await legacyServices(id)
    expect(detail.services).toEqual(
      legacy.map((s) => ({
        id: Number(s.id),
        idService: Number(s.id_service_invoice),
        name: String(s.nombre),
        // «Service Price»: el precio del renglón, sin multiplicar por la cantidad (`detail.js:184`).
        price: num(s.price),
        qty: Number(s.qty),
        invoiceNumber: text(s.full_nro),
        invoiceType: num(s.statement_type),
        // De las dos `fecha_create` legacy se queda con la última: la de la invoice.
        invoiceDate: text(s.fecha_create),
        sent: s.sended === null || s.sended === '' ? null : Number(s.sended) === 1 ? true : Number(s.sended) === 0 ? false : null,
        checkDate: text(s.check_fecha),
        checkNumber: text(s.check_number),
      })),
    )
    return detail
  }

  describe('detalle', () => {
    it('una WO con invoice y cheque: cabecera y servicios iguales a legacy', async () => {
      // Los dos caminos del cheque: el cobro de un servicio de la WO y el cobro de la invoice entera. Se busca desde el cobro.
      const paid = (join: string, missing: string) =>
        one(
          `SELECT i.id AS id
             FROM BILLING b
             JOIN BILLING_WO_REL bwr ON bwr.id_billing = b.id
             JOIN INVOICE_STATEMENT_INV_REL isir ON ${join}
             JOIN INVOICE_STATEMENT iss ON iss.id = isir.id_statement AND iss.estado = 1
             JOIN INVOICE i ON i.id = isir.id_invoice AND i.id_dealer_provider = ? AND i.estado = 1 AND (i.approved IS NULL OR i.approved = 1)
             LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
            WHERE b.estado = 1 AND b.id > (SELECT MAX(id) - 5000 FROM BILLING)
              AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
            ORDER BY b.id DESC, i.id DESC LIMIT 1`,
          [company],
          missing,
        ).then((r) => Number(r.id))
      for (const id of [
        await paid('isir.id = bwr.id_statement_inv_rel', 'una WO de la empresa con un servicio cobrado'),
        await paid('isir.id_statement = bwr.id_statement', 'una WO de la empresa con su invoice cobrada entera'),
      ]) {
        const detail = await compareDetail(id)
        expect(detail.services.some((s) => s.invoiceNumber !== null && s.checkDate !== null)).toBe(true)
      }
    })

    it('una WO con varios servicios, y una con un servicio con cantidad mayor a 1: el precio es el unitario', async () => {
      await compareDetail(await visibleWo('i.estado = 1 AND (SELECT COUNT(*) FROM INVOICE_SERVICE_REL isr WHERE isr.id_invoice = i.id) >= 3', 'una WO de la empresa con tres o más servicios'))
      // Se busca desde el servicio: las WO con cantidad son pocas y pueden ser viejas.
      const candidates: Array<{ id: unknown }> = await srs.query(
        'SELECT DISTINCT isr.id_invoice AS id FROM INVOICE_SERVICE_REL isr WHERE isr.qty > 1 AND isr.price > 0 ORDER BY isr.id_invoice DESC LIMIT 500',
      )
      if (!candidates.length) throw new Error('La copia local no tiene un servicio con cantidad mayor a 1 y precio')
      const found = await one(
        `SELECT i.id AS id, i.id_dealer_provider AS company
           FROM INVOICE i
           JOIN CONTRATISTA c ON c.id = i.id_dealer_provider AND ${SELECTABLE_PROVIDER}
           LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
          WHERE i.id IN (${candidates.map((x) => Number(x.id)).join(',')}) AND i.estado = 1 AND (i.approved IS NULL OR i.approved = 1)
            AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
          ORDER BY i.id DESC LIMIT 1`,
        [],
        'una WO visible con un servicio con cantidad mayor a 1 y precio',
      )
      const wo = { id: Number(found.id), viewer: generalOf(Number(found.company)) }
      const detail = await compareDetail(wo.id, wo.viewer)
      const withQty = detail.services.find((s) => s.qty > 1 && (s.price ?? 0) > 0)!
      const [{ price, qty }]: Array<{ price: unknown; qty: unknown }> = await srs.query('SELECT price, qty FROM INVOICE_SERVICE_REL WHERE id = ?', [withQty.id])
      expect(withQty.price).toBe(Number(price))
      // Y no es precio × cantidad (lo que mostraba la maqueta).
      expect(withQty.price).not.toBe(Number(price) * Number(qty))
    })

    it('WO con Salesperson de contacto, de texto libre, con RO y PO, con promesa, con ubicación, con daños y fotos; y una eliminada', async () => {
      const cases: Array<[string, string]> = [
        [`i.estado = 1 AND i.id_phone > 0 AND i.ro <> '' AND i.po <> ''`, 'una WO con Salesperson de contacto, RO y PO'],
        ['i.estado = 1 AND i.promise_datetime IS NOT NULL', 'una WO con promesa'],
        ['i.estado = 1 AND i.lat IS NOT NULL', 'una WO con ubicación'],
        [`i.estado = 1 AND COALESCE(i.id_phone, 0) = 0 AND i.salesman <> ''`, 'una WO con Salesperson de texto libre'],
        ['i.estado = 1 AND i.damage IS NOT NULL AND i.have_image > 0', 'una WO con daños y fotos'],
        ['i.estado = 1 AND i.have_wo_image > 0', 'una WO con adjuntos'],
      ]
      for (const [condition, missing] of cases) {
        const wo = await anyVisibleWo(condition, missing)
        await compareDetail(wo.id, wo.viewer)
      }
      const deleted = await compareDetail(await visibleWo('i.estado = 0', 'una WO eliminada'))
      expect(deleted.deleted).toBe(true)
    })

    it('un interno con casillas distintas por dealer: el detalle respeta Price, RO, PO y Salesperson del dealer de la WO', async () => {
      const u = await internalWithMixedPrice()
      const view = await loadWoView(srs, u.viewer, null)
      expect(view.hasMap).toBe(true)
      for (const [dealer, sees] of [
        [u.priceDealer, true],
        [u.noPriceDealer, false],
      ] as Array<[number, boolean]>) {
        const row = await one(
          `SELECT i.id AS id FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
            WHERE i.id_dealer_provider = ? AND d.id_dealer = ? AND i.estado = 1 AND (i.approved IS NULL OR i.approved = 1)
              AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
              AND EXISTS (SELECT 1 FROM INVOICE_SERVICE_REL isr WHERE isr.id_invoice = i.id AND isr.price > 0)
            ORDER BY i.id DESC LIMIT 1`,
          [u.company, dealer],
          `una WO con precio del dealer ${dealer}`,
        )
        const detail = await core.detail(u.viewer, view, Number(row.id))
        const flags = woViewFlagsFor(view, dealer)
        expect(flags.viewPrice).toBe(sees)
        expect(detail.view).toEqual({ ro: flags.viewRo, po: flags.viewPo, salesperson: flags.viewSalesman, price: sees })
        const legacy = await legacyServices(Number(row.id))
        expect(detail.services.map((s) => s.price)).toEqual(legacy.map((s) => (sees ? num(s.price) : null)))
        if (!flags.viewRo) expect(detail.ro).toBeNull()
        if (!flags.viewPo) expect(detail.po).toBeNull()
        if (!flags.viewSalesman) expect(detail.salesperson).toBeNull()
      }
    })
  })

  // ── Historial ────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `LogChangeDao::load` como lo llama `verLog` (`LogChangeDao.php:107-113`): orden por fecha, tope 100. */
  const legacyLog = (id: number, excludePiecework: boolean, limit = 'LIMIT 0,100'): Promise<Array<Record<string, any>>> =>
    srs.query(
      `SELECT log.id, log.id_invoice_service,log.id_invoice,log.id_invoice_statement,log.id_billing, log.id_dealer_rel,log.id_autor, log.desc_cambio,
              DATE_FORMAT(log.fecha, '%Y-%m-%d %H:%i:%s') AS fecha, log.desc_json, log.origen
            , u.nombre
         FROM LOG_CHANGE log
         INNER JOIN usuarios u ON u.id_usuario=log.id_autor
         WHERE 1 AND log.id_invoice=${id}
         ${excludePiecework ? "AND (log.desc_json IS NULL OR (IFNULL(JSON_VALUE(log.desc_json,'$.kind'),'') <> 'employee_piecework' AND IFNULL(JSON_VALUE(log.desc_json,'$.migration'),'') <> '039'))" : ''}
         ORDER BY log.fecha, log.id
         ${limit}`,
    )
  const asLegacyRow = (r: Record<string, any>) => ({ id: Number(r.id), change: String(r.desc_cambio), author: String(r.nombre), date: String(r.fecha), source: String(r.origen ?? '').trim().split(' ')[0] })
  const withoutAge = (rows: Array<Record<string, any>>) => rows.map(({ age: _age, ...rest }) => rest)

  describe('historial', () => {
    it('hasta 100 movimientos: las mismas filas y el mismo orden que legacy, y cada tiempo igual a `date_diff` de PHP', async () => {
      const id = await visibleWo(
        `i.estado = 1 AND (SELECT COUNT(*) FROM LOG_CHANGE l WHERE l.id_invoice = i.id) BETWEEN 8 AND 60
         AND (SELECT COUNT(DISTINCT DATE(l.fecha)) FROM LOG_CHANGE l WHERE l.id_invoice = i.id) >= 2`,
        'una WO con entre 8 y 60 movimientos en más de un día',
      )
      const log = await core.log(general, id, { viewPiecework: true })
      const legacy = await legacyLog(id, false)
      expect(log.truncated).toBe(false)
      expect(withoutAge(log.rows)).toEqual(legacy.map(asLegacyRow))
      expect(log.rows[0].age).toBeNull()
      const pairs = legacy.slice(1).map((r, i) => [String(legacy[i].fecha), String(r.fecha)] as [string, string])
      const php = phpDateDiff(pairs)
      expect(log.rows.slice(1).map((r) => [r.age!.years, r.age!.months, r.age!.days, r.age!.hours, r.age!.minutes])).toEqual(php)
    })

    it('más de 100 movimientos (D-H): legacy trae los 100 primeros; Nest, los 100 más nuevos, de viejo a nuevo', async () => {
      const many: Array<{ id: unknown }> = await srs.query(
        'SELECT l.id_invoice AS id FROM LOG_CHANGE l WHERE l.id_invoice IS NOT NULL GROUP BY l.id_invoice HAVING COUNT(*) BETWEEN 101 AND 400 ORDER BY l.id_invoice DESC LIMIT 200',
      )
      if (!many.length) throw new Error('La copia local no tiene una WO con más de 100 movimientos')
      const row = await one(
        `SELECT i.id AS id, i.id_dealer_provider AS company
           FROM INVOICE i
           JOIN CONTRATISTA c ON c.id = i.id_dealer_provider AND ${SELECTABLE_PROVIDER}
           LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
          WHERE i.id IN (${many.map((m) => Number(m.id)).join(',')}) AND (i.approved IS NULL OR i.approved = 1)
            AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
          ORDER BY i.id DESC LIMIT 1`,
        [],
        'una WO visible con más de 100 movimientos',
      )
      const id = Number(row.id)
      const log = await core.log(generalOf(Number(row.company)), id, { viewPiecework: true })
      const all = await legacyLog(id, false, '')
      expect(all.length).toBeGreaterThan(100)
      expect(log.truncated).toBe(true)
      expect(withoutAge(log.rows)).toEqual(all.slice(-100).map(asLegacyRow))
      // La diferencia con legacy, a la vista: sus 100 son los más viejos.
      const legacy = await legacyLog(id, false)
      expect(legacy.map((r) => Number(r.id))).toEqual(all.slice(0, 100).map((r) => Number(r.id)))
      expect(log.rows[99].id).toBe(Number(all[all.length - 1].id))
    })

    it('sin «Work Orders > View Piecework» no van las filas de piecework por empleado; con el permiso, sí', async () => {
      const row = await one(
        `SELECT l.id_invoice AS id, i.id_dealer_provider AS company
           FROM LOG_CHANGE l
           JOIN INVOICE i ON i.id = l.id_invoice AND (i.approved IS NULL OR i.approved = 1)
           JOIN CONTRATISTA c ON c.id = i.id_dealer_provider AND ${SELECTABLE_PROVIDER}
           LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
          WHERE l.id > (SELECT MAX(id) - 500000 FROM LOG_CHANGE) AND l.desc_json IS NOT NULL
            AND (JSON_VALUE(l.desc_json, '$.kind') = 'employee_piecework' OR JSON_VALUE(l.desc_json, '$.migration') = '039')
            AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
          GROUP BY l.id_invoice, i.id_dealer_provider ORDER BY l.id_invoice DESC LIMIT 1`,
        [],
        'una WO con filas de piecework por empleado en el historial',
      )
      const id = Number(row.id)
      const viewer = generalOf(Number(row.company))
      const without = await core.log(viewer, id, { viewPiecework: false })
      const withIt = await core.log(viewer, id, { viewPiecework: true })
      expect(withoutAge(without.rows)).toEqual((await legacyLog(id, true)).map(asLegacyRow))
      expect(withoutAge(withIt.rows)).toEqual((await legacyLog(id, false)).map(asLegacyRow))
      expect(withIt.rows.length).toBeGreaterThan(without.rows.length)
    })

    it('«Total age»: Completed con fecha de Done, del alta a Done (como `date_diff`); sin fecha de Done, nulo; sin terminar, hasta ahora', async () => {
      const done = await one(
        `SELECT i.id AS id, DATE_FORMAT(i.fecha_alta, '%Y-%m-%d %H:%i:%s') AS alta,
                CONCAT(DATE_FORMAT(i.date_last_chg_workflow, '%Y-%m-%d'), ' ', COALESCE(TIME_FORMAT(i.time_last_chg_workflow, '%H:%i:%s'), '00:00:00')) AS done
           FROM INVOICE i LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
          WHERE i.id_dealer_provider = ? AND i.estado = 1 AND i.id_workflow = 7 AND i.date_last_chg_workflow IS NOT NULL AND (i.approved IS NULL OR i.approved = 1)
            AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
            AND DATE(i.fecha_alta) < i.date_last_chg_workflow
          ORDER BY i.id DESC LIMIT 1`,
        [company],
        'una WO Completed con fecha de Done posterior al día del alta',
      )
      const age = (await core.log(general, Number(done.id), { viewPiecework: true })).totalAge!
      expect([[age.years, age.months, age.days, age.hours, age.minutes]]).toEqual(phpDateDiff([[String(done.alta), String(done.done)]]))

      const noDate = await visibleWo('i.id_workflow = 7 AND i.date_last_chg_workflow IS NULL', 'una WO Completed sin fecha de Done')
      expect((await core.log(general, noDate, { viewPiecework: true })).totalAge).toBeNull()

      const open = await one(
        `SELECT i.id AS id, DATE_FORMAT(i.fecha_alta, '%Y-%m-%d %H:%i:%s') AS alta FROM INVOICE i LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
          WHERE i.id_dealer_provider = ? AND i.estado = 1 AND i.id_workflow IN (5, 6) AND (i.approved IS NULL OR i.approved = 1)
            AND NOT (COALESCE(ia.has_delay_associate_service, 0) = 1 AND ia.id_work_order_main IS NOT NULL)
          ORDER BY i.id DESC LIMIT 1`,
        [company],
        'una WO sin terminar',
      )
      const now: WoNow = { today, now: `${today} 23:30:00` }
      const openAge = (await core.log(general, Number(open.id), { viewPiecework: true }, now)).totalAge!
      expect([[openAge.years, openAge.months, openAge.days, openAge.hours, openAge.minutes]]).toEqual(phpDateDiff([[String(open.alta), now.now]]))
    })
  })

  // ── Avisos ───────────────────────────────────────────────────────────────────────────────────────────────────────

  /** `InvoiceDao::getCountServiceAdded` (`InvoiceDao.php:1654-1677`), con el csv y la restricción pegados como hace PHP. */
  const legacyServicesAdded = async (idCompany: number, dealers: number[], userWhere = ''): Promise<number> => {
    const rows: Array<{ cant: unknown }> = await srs.query(
      `SELECT count(DISTINCT isr.id_invoice) cant
         FROM INVOICE_SERVICE_REL isr
         INNER JOIN INVOICE_SERVICE _is ON _is.id=isr.id_service_invoice AND isr.is_readed=0 AND isr.id_usuario_add_service is not null
         INNER JOIN DEPARTMENT dp ON dp.id=_is.id_department
         INNER JOIN INVOICE i ON i.id=isr.id_invoice AND i.estado=1
         WHERE 1 ${userWhere}AND (NOT (i.not_show_until_approve=1 AND i.approved=0 and IS_USER_EXTERNAL(i.id_author)=1 AND i.id_workflow=15)) AND i.id_dealer_provider=${idCompany}  AND dp.id_dealer IN (${dealers.join(',')}) `,
    )
    return Number(rows[0].cant)
  }

  describe('avisos', () => {
    it('servicios agregados: la misma cuenta que legacy, para el Admin General y para un interno', async () => {
      // La empresa con más servicios agregados sin leer.
      const row = await one(
        `SELECT i.id_dealer_provider AS company, COUNT(DISTINCT isr.id_invoice) AS n
           FROM INVOICE_SERVICE_REL isr JOIN INVOICE i ON i.id = isr.id_invoice AND i.estado = 1
           JOIN CONTRATISTA c ON c.id = i.id_dealer_provider AND ${SELECTABLE_PROVIDER}
          WHERE isr.is_readed = 0 AND isr.id_usuario_add_service IS NOT NULL
          GROUP BY i.id_dealer_provider ORDER BY n DESC, i.id_dealer_provider LIMIT 1`,
        [],
        'una empresa con servicios agregados sin leer',
      )
      const idCompany = Number(row.company)
      const dealers: number[] = (
        await srs.query(
          `SELECT dp.id_dealer AS id FROM INVOICE_SERVICE_REL isr
             JOIN INVOICE_SERVICE _is ON _is.id = isr.id_service_invoice JOIN DEPARTMENT dp ON dp.id = _is.id_department
             JOIN INVOICE i ON i.id = isr.id_invoice AND i.estado = 1 AND i.id_dealer_provider = ?
            WHERE isr.is_readed = 0 AND isr.id_usuario_add_service IS NOT NULL
            GROUP BY dp.id_dealer ORDER BY COUNT(*) DESC, dp.id_dealer LIMIT 5`,
          [idCompany],
        )
      ).map((r: any) => Number(r.id))
      const expected = await legacyServicesAdded(idCompany, dealers)
      expect(expected).toBeGreaterThan(0)
      expect(await core.servicesAdded(generalOf(idCompany), dealers)).toBe(expected)
      expect(await core.servicesAdded(generalOf(idCompany), dealers.slice(0, 1))).toBe(await legacyServicesAdded(idCompany, dealers.slice(0, 1)))
      // Por `/notices`: con «notify» en la empresa va el número; sin «notify», nulo.
      expect((await core.notices(generalOf(idCompany), dealers, { companyHasNotify: true }, { today, now: `${today} 12:00:00` })).servicesAdded).toBe(expected)
      expect((await core.notices(generalOf(idCompany), dealers, { companyHasNotify: false }, { today, now: `${today} 12:00:00` })).servicesAdded).toBeNull()

      // Un interno no administrador de esa empresa: legacy suma `RESTRICTION_DEALER_V2(usuario, dp.id_dealer)`.
      const user = await one(
        `SELECT u.id_usuario AS id FROM usuarios u
          WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? AND COALESCE(u.id_rol, 0) NOT IN (1, 2) AND IS_USER_DEALER(u.id_usuario) = 0
            AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL a WHERE a.id_usuario = u.id_usuario AND a.id_rol IN (1, 2))
            AND EXISTS (SELECT 1 FROM USUARIO_ROL_REL rr JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 AND r.tipo = 1 WHERE rr.id_usuario = u.id_usuario AND rr.id_dealer_asigned IN (${dealers.join(',')}))
          ORDER BY (SELECT COUNT(*) FROM USUARIO_ROL_REL rr WHERE rr.id_usuario = u.id_usuario), u.id_usuario LIMIT 1`,
        [idCompany],
        'un interno no administrador con alguno de esos dealers',
      )
      const viewer = await userViewer(Number(user.id), idCompany)
      expect(await core.servicesAdded(viewer, dealers)).toBe(await legacyServicesAdded(idCompany, dealers, ` AND RESTRICTION_DEALER_V2(${Number(user.id)},dp.id_dealer) `))
    })

    it('repeticiones: las mismas WO y el mismo orden que legacy, con el mismo «hoy»', async () => {
      // Empresa y dealers con servicios con repetición, y un «hoy» en que haya alguna WO para avisar.
      const row = await one(
        `SELECT s.id_dealer_provider AS company, COUNT(*) AS n
           FROM INVOICE_SERVICE s JOIN DEPARTMENT d ON d.id = s.id_department AND d.id_dealer_provider = s.id_dealer_provider
           JOIN CONTRATISTA c ON c.id = s.id_dealer_provider AND ${SELECTABLE_PROVIDER}
          WHERE s.repetition_interval > 0
            AND EXISTS (SELECT 1 FROM INVOICE_SERVICE_REL isr JOIN INVOICE i ON i.id = isr.id_invoice AND i.estado = 1 WHERE isr.id_service_invoice = s.id)
          GROUP BY s.id_dealer_provider ORDER BY n DESC, s.id_dealer_provider LIMIT 1`,
        [],
        'una empresa con servicios con repetición usados en alguna WO',
      )
      const idCompany = Number(row.company)
      const dealers: number[] = (
        await srs.query(
          `SELECT DISTINCT d.id_dealer AS id FROM INVOICE_SERVICE s JOIN DEPARTMENT d ON d.id = s.id_department
            WHERE s.repetition_interval > 0 AND s.id_dealer_provider = ? AND d.id_dealer_provider = ? ORDER BY d.id_dealer LIMIT 20`,
          [idCompany, idCompany],
        )
      ).map((r: any) => Number(r.id))

      /** `InvoiceDao::load` con `hasAlarmRepetition` (`InvoiceDao.php:162-180, 469-545`), con `CURRENT_DATE` cambiado por el día (D-E). */
      const legacy = (day: string): Promise<Array<Record<string, any>>> =>
        srs.query(
          `SELECT i.id, i.full_nro, DATE_FORMAT(i.fecha_alta, '%Y-%m-%d %H:%i:%s') AS fecha_alta, c.vin, c.year, c.color, make.nombre make_nombre, model.nombre model_nombre
                , GET_SERVICES_NAMES_BY_WO(i.id) invoice_services_names
             FROM INVOICE i
             INNER JOIN CONTRATISTA dealer_prov ON dealer_prov.id=i.id_dealer_provider
             INNER JOIN CONTRATISTA comp_prov ON comp_prov.id=dealer_prov.id_empresa
             INNER JOIN usuarios u ON u.id_usuario=i.id_author
             INNER JOIN DEPARTMENT dpto ON dpto.id=i.id_department
             INNER JOIN CONTRATISTA dealer ON dealer.id=dpto.id_dealer
             INNER JOIN WORKFLOW w ON w.id=i.id_workflow
             INNER JOIN CAR c ON c.id=i.id_car
             INNER JOIN datos_parametricos make ON make.id_dato_parametrico=c.id_make
             INNER JOIN datos_parametricos model ON model.id_dato_parametrico=c.id_model
             WHERE 1 AND i.id IN (
                            SELECT i.id FROM INVOICE i
                            INNER JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice=i.id
                            INNER JOIN INVOICE_SERVICE lis ON lis.id = isr.id_service_invoice
                            INNER JOIN DEPARTMENT d ON d.id=i.id_department
                            WHERE lis.repetition_interval > 0
                            AND DATEDIFF('${day}', DATE(i.fecha_alta)) BETWEEN lis.repetition_interval AND lis.repetition_interval + 6
                            AND i.id_dealer_provider=${idCompany} AND d.id_dealer IN (${dealers.join(',')}) AND i.estado=1
                            AND not EXISTS (
                            SELECT li.id FROM INVOICE li
                                INNER JOIN INVOICE_SERVICE_REL lisr ON lisr.id_invoice=li.id
                                INNER JOIN INVOICE_SERVICE_BREAK_INTERVAL isbi ON isbi.id_inv_service_break=lisr.id_service_invoice
                                WHERE li.id_car=i.id_car AND li.id_dealer_provider=i.id_dealer_provider AND li.estado=1
                            ))
               AND i.estado=1 AND i.id_dealer_provider=${idCompany} AND dpto.id_dealer IN (${dealers.join(',')})
             ORDER BY i.fecha_alta DESC, i.wo_nro DESC, i.id DESC
             LIMIT 0,100`,
        )

      // Un «hoy» con WO para avisar: el día N después de una WO con un servicio de intervalo N (el más reciente que dé algo).
      const candidates: Array<{ day: unknown }> = await srs.query(
        `SELECT DISTINCT DATE_FORMAT(DATE_ADD(DATE(i.fecha_alta), INTERVAL lis.repetition_interval DAY), '%Y-%m-%d') AS day
           FROM INVOICE i JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id JOIN INVOICE_SERVICE lis ON lis.id = isr.id_service_invoice AND lis.repetition_interval > 0
           JOIN DEPARTMENT d ON d.id = i.id_department
          WHERE i.id_dealer_provider = ? AND i.estado = 1 AND d.id_dealer IN (${dealers.join(',')})
          ORDER BY i.id DESC LIMIT 40`,
        [idCompany],
      )
      let compared = 0
      let nonEmpty = 0
      for (const c of [...candidates.map((x) => String(x.day)), today]) {
        const expected = await legacy(c)
        const got = await core.repetitions(generalOf(idCompany), dealers, { today: c, now: `${c} 12:00:00` })
        expect({ day: c, ids: got.map((r) => r.id) }).toEqual({ day: c, ids: expected.map((r) => Number(r.id)) })
        compared++
        if (expected.length > 0) {
          nonEmpty++
          expect(got[0]).toMatchObject({
            fullNro: String(expected[0].full_nro),
            createdAt: String(expected[0].fecha_alta),
            vin: String(expected[0].vin),
            carYear: num(expected[0].year),
            carMake: String(expected[0].make_nombre),
            carModel: String(expected[0].model_nombre),
            carColor: text(expected[0].color),
          })
          expect(got[0].services.map((s) => s.name).join(',')).toBe(
            String(expected[0].invoice_services_names)
              .split(',')
              .map((s) => s.split('|')[0])
              .join(','),
          )
        }
        if (nonEmpty >= 3) break
      }
      console.info(`Repeticiones: ${compared} días comparados con legacy, ${nonEmpty} con alguna WO para avisar`)
      expect(compared).toBeGreaterThan(0)
      // Un dealer sin servicios con repetición: no busca y devuelve vacío, como legacy.
      const none = await srs.query(
        `SELECT d.id_dealer AS id FROM DEPARTMENT d WHERE d.id_dealer_provider = ?
            AND NOT EXISTS (SELECT 1 FROM INVOICE_SERVICE s JOIN DEPARTMENT d2 ON d2.id = s.id_department WHERE d2.id_dealer = d.id_dealer AND s.repetition_interval > 0 AND s.id_dealer_provider = ?)
          GROUP BY d.id_dealer LIMIT 1`,
        [idCompany, idCompany],
      )
      if (none.length) expect(await core.repetitions(generalOf(idCompany), [Number(none[0].id)], { today, now: `${today} 12:00:00` })).toEqual([])
    })

    it('Service Reminders: los recordatorios de los dealers del usuario y la cuenta de WO de hoy, como legacy', async () => {
      // Un usuario que recibe el aviso, con filas de rol en dealers cuya relación vigente con su empresa tiene recordatorios.
      const row = await one(
        `SELECT u.id_usuario AS id, u.id_contratista_owner AS company, COUNT(DISTINCT rr.id_dealer_asigned) AS n
           FROM usuarios u
           JOIN CONTRATISTA c ON c.id = u.id_contratista_owner AND ${SELECTABLE_PROVIDER}
           JOIN USUARIO_ROL_REL rr ON rr.id_usuario = u.id_usuario
           JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1
           JOIN DEALER_REL dr ON dr.id_dealer_customer = rr.id_dealer_asigned AND dr.id_dealer_provider = u.id_contratista_owner AND dr.fecha_end IS NULL AND dr.estado = 1
           JOIN DEALER_REL_ADDITIONAL dra ON dra.ID = dr.id AND dra.json_service_notification IS NOT NULL AND dra.json_service_notification NOT IN ('', '[]')
          WHERE u.receive_notif_reminder_service_created = 1 AND u.estado = 1 AND u.is_inactive = 0 AND COALESCE(u.id_rol, 0) NOT IN (1, 2)
            AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL a WHERE a.id_usuario = u.id_usuario AND a.id_rol IN (1, 2))
          GROUP BY u.id_usuario, u.id_contratista_owner ORDER BY n DESC, u.id_usuario LIMIT 1`,
        [],
        'un usuario que recibe recordatorios, con dealers que los tienen configurados',
      )
      const idUsuario = Number(row.id)
      const idCompany = Number(row.company)
      const viewer = await userViewer(idUsuario, idCompany)

      // Lo esperado, armado acá como `getNotificationService` (`workorders/index.php:72-99`): por cada dealer de las filas
      // de rol, la primera relación vigente y su lista; la cuenta, con la consulta de `countWoCreated`.
      const dealers: Array<{ id: unknown }> = await srs.query(
        `SELECT DISTINCT rr.id_dealer_asigned AS id FROM USUARIO_ROL_REL rr JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1
          WHERE rr.id_usuario = ? AND rr.id_dealer_asigned > 0 ORDER BY rr.id_dealer_asigned`,
        [idUsuario],
      )
      // «Hoy»: el último día en que alguno de esos dealers tuvo una WO con un servicio de sus recordatorios (para que alguna
      // cuenta dé más que cero); si no hay ninguno, el último día con movimiento de la empresa.
      const configured: Array<{ dealer: unknown; json: unknown }> = await srs.query(
        `SELECT dc.id_dealer_customer AS dealer, dra.json_service_notification AS json FROM DEALER_REL dc JOIN DEALER_REL_ADDITIONAL dra ON dra.id = dc.id
          WHERE dc.estado = 1 AND dc.fecha_end IS NULL AND dc.id_dealer_provider = ? AND dc.id_dealer_customer IN (${dealers.map((d) => Number(d.id)).join(',')})
            AND dra.json_service_notification IS NOT NULL AND dra.json_service_notification NOT IN ('', '[]')`,
        [idCompany],
      )
      const serviceIds = configured.flatMap((c) => (JSON.parse(String(c.json)) as Array<{ idService: unknown }>).map((s) => Number(s.idService))).filter((n) => n > 0)
      const withWo: Array<{ day: unknown }> = serviceIds.length
        ? await srs.query(
            `SELECT DATE_FORMAT(MAX(i.fecha_alta), '%Y-%m-%d') AS day FROM INVOICE_SERVICE_REL isr JOIN INVOICE i ON i.id = isr.id_invoice AND i.estado = 1 AND i.id_dealer_provider = ?
              WHERE isr.id_service_invoice IN (${serviceIds.join(',')})`,
            [idCompany],
          )
        : []
      const day = withWo[0]?.day ? String(withWo[0].day) : await todayOf(idCompany)
      const legacyCount = async (idDealer: number, idService: number): Promise<{ legacy: number; midnight: number }> => {
        const from = `FROM INVOICE i
             INNER JOIN CONTRATISTA dealer_prov ON dealer_prov.id=i.id_dealer_provider
             INNER JOIN CONTRATISTA comp_prov ON comp_prov.id=dealer_prov.id_empresa
             INNER JOIN usuarios u ON u.id_usuario=i.id_author
             INNER JOIN DEPARTMENT dpto ON dpto.id=i.id_department
             INNER JOIN CONTRATISTA dealer ON dealer.id=dpto.id_dealer
             INNER JOIN WORKFLOW w ON w.id=i.id_workflow
             INNER JOIN CAR c ON c.id=i.id_car
             INNER JOIN datos_parametricos make ON make.id_dato_parametrico=c.id_make
             INNER JOIN datos_parametricos model ON model.id_dato_parametrico=c.id_model
             WHERE 1 AND EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr WHERE isr.id_service_invoice=${idService} AND isr.id_invoice=i.id)
               AND i.estado=1 AND i.id_dealer_provider=${idCompany} AND dpto.id_dealer=${idDealer}
               AND RESTRICTION_DEALER_V2(${idUsuario},dealer.id)`
        const [a]: Array<{ n: unknown }> = await srs.query(`SELECT COUNT(*) n ${from} AND i.fecha_alta>='${day}' AND i.fecha_alta<=DATE_ADD('${day}', INTERVAL 1 DAY)`)
        // D-F: la WO de las 00:00:00 exactas del día siguiente, que legacy cuenta y PRO no.
        const [b]: Array<{ n: unknown }> = await srs.query(`SELECT COUNT(*) n ${from} AND i.fecha_alta=DATE_ADD('${day}', INTERVAL 1 DAY)`)
        return { legacy: Number(a.n), midnight: Number(b.n) }
      }
      const expected: Array<Record<string, unknown>> = []
      for (const d of dealers) {
        const idDealer = Number(d.id)
        const rels: Array<{ json: unknown; name: unknown }> = await srs.query(
          `SELECT dra.json_service_notification AS json, GET_DEALER_NAME_BY_PROVIDER(dc.id_dealer_provider, dc.id_dealer_customer) AS name
             FROM DEALER_REL dc LEFT JOIN DEALER_REL_ADDITIONAL dra ON dra.id = dc.id
            WHERE dc.estado = 1 AND dc.id_dealer_customer = ${idDealer} AND dc.id_dealer_provider = ${idCompany} AND dc.fecha_end IS NULL
            ORDER BY dc.fecha_ini, dc.id LIMIT 1`,
        )
        if (!rels.length || !rels[0].json) continue
        for (const item of JSON.parse(String(rels[0].json)) as Array<{ time: string; idService: number }>) {
          const count = await legacyCount(idDealer, Number(item.idService))
          const [h, m] = String(item.time).split(':')
          // El nombre no es el guardado en el JSON: `castServiceNotification` lo arma con el servicio (`DealerRelDao.php:70-83`).
          const names: Array<{ dealer: unknown; department: unknown; nombre: unknown }> = await srs.query(
            `SELECT GET_DEALER_NAME_BY_PROVIDER(d.id_dealer_provider,d.id_dealer ) dealer, d.nombre department, _is.nombre nombre
               FROM INVOICE_SERVICE _is INNER JOIN DEPARTMENT d ON d.id = _is.id_department WHERE _is.id=${Number(item.idService)}`,
          )
          const name = names.length ? `${names[0].dealer} - ${names[0].department} - ${names[0].nombre}` : ''
          expected.push({ idDealer, dealerName: String(rels[0].name), idService: Number(item.idService), name, time: `${h.padStart(2, '0')}:${m}`, count: count.legacy - count.midnight })
        }
      }
      expect(expected.length).toBeGreaterThan(0)

      // A última hora del día todos los recordatorios ya pasaron su hora: todos con cuenta.
      const late = await core.reminders(viewer, { today: day, now: `${day} 23:59:00` })
      expect(late).toEqual(expected)
      // A primera hora ninguno pasó: mismos recordatorios, sin cuenta.
      const early = await core.reminders(viewer, { today: day, now: `${day} 00:00:00` })
      expect(early).toEqual(expected.map((e) => ({ ...e, count: null })))
      console.info(`Service Reminders: usuario ${idUsuario}, ${expected.length} recordatorios en ${new Set(expected.map((e) => e.idDealer)).size} dealers, día ${day}; cuentas: ${expected.map((e) => e.count).join(',')}`)

      // El Admin General no tiene filas de rol: legacy no le arma ninguno.
      expect(await core.reminders(generalOf(idCompany), { today: day, now: `${day} 23:59:00` })).toEqual([])
      // Un usuario que no recibe el aviso: ninguno (en legacy lo decide el navegador).
      const [off]: Array<{ id: unknown }> = await srs.query(
        `SELECT u.id_usuario AS id FROM usuarios u JOIN USUARIO_ROL_REL rr ON rr.id_usuario = u.id_usuario
          WHERE u.id_contratista_owner = ? AND u.estado = 1 AND u.receive_notif_reminder_service_created = 0 AND rr.id_dealer_asigned IN (${dealers.map((d) => Number(d.id)).join(',')})
            AND COALESCE(u.id_rol, 0) NOT IN (1, 2) LIMIT 1`,
        [idCompany],
      )
      if (off) expect(await core.reminders(await userViewer(Number(off.id), idCompany), { today: day, now: `${day} 23:59:00` })).toEqual([])
    })
  })

  // ── C12: casillas distintas por dealer, sobre el núcleo de la lista ──────────────────────────────────────────────

  /** Un interno con mapa que ve Price en un dealer y no en otro, los dos con WO recientes con precio. */
  async function internalWithMixedPrice() {
    const row = await one(
      `SELECT u.id_usuario AS id, u.id_contratista_owner AS company,
              (SELECT rr.id_dealer_asigned FROM USUARIO_ROL_REL rr JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 AND r.tipo = 1
                WHERE rr.id_usuario = u.id_usuario AND rr.view_price = 1
                  AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL x JOIN ROL rx ON rx.id_rol = x.id_rol AND rx.estado = 1 WHERE x.id_usuario = u.id_usuario AND x.id_dealer_asigned = rr.id_dealer_asigned AND x.id > rr.id)
                  AND (SELECT COUNT(*) FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
                        WHERE d.id_dealer = rr.id_dealer_asigned AND i.id_dealer_provider = u.id_contratista_owner AND i.estado = 1 AND i.id > (SELECT MAX(id) - 300000 FROM INVOICE)) >= 5
                ORDER BY rr.id_dealer_asigned LIMIT 1) AS priceDealer,
              (SELECT rr.id_dealer_asigned FROM USUARIO_ROL_REL rr JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 AND r.tipo = 1
                WHERE rr.id_usuario = u.id_usuario AND rr.view_price = 0
                  AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL x JOIN ROL rx ON rx.id_rol = x.id_rol AND rx.estado = 1 WHERE x.id_usuario = u.id_usuario AND x.id_dealer_asigned = rr.id_dealer_asigned AND x.id > rr.id)
                  AND (SELECT COUNT(*) FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
                        WHERE d.id_dealer = rr.id_dealer_asigned AND i.id_dealer_provider = u.id_contratista_owner AND i.estado = 1 AND i.id > (SELECT MAX(id) - 300000 FROM INVOICE)) >= 5
                ORDER BY rr.id_dealer_asigned LIMIT 1) AS noPriceDealer
         FROM usuarios u
         JOIN CONTRATISTA c ON c.id = u.id_contratista_owner AND ${SELECTABLE_PROVIDER}
        WHERE u.estado = 1 AND u.is_inactive = 0 AND COALESCE(u.id_rol, 0) NOT IN (1, 2) AND IS_USER_DEALER(u.id_usuario) = 0
          AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL a WHERE a.id_usuario = u.id_usuario AND a.id_rol IN (1, 2))
          AND EXISTS (SELECT 1 FROM USUARIO_ROL_REL rr WHERE rr.id_usuario = u.id_usuario AND rr.view_price = 0 AND rr.id_dealer_asigned > 0)
          AND EXISTS (SELECT 1 FROM USUARIO_ROL_REL rr WHERE rr.id_usuario = u.id_usuario AND rr.view_price = 1 AND rr.id_dealer_asigned > 0)
        HAVING priceDealer IS NOT NULL AND noPriceDealer IS NOT NULL
        ORDER BY u.id_usuario LIMIT 1`,
      [],
      'un interno con Price en un dealer y sin Price en otro, los dos con WO recientes',
    )
    const idCompany = Number(row.company)
    return { idUsuario: Number(row.id), company: idCompany, priceDealer: Number(row.priceDealer), noPriceDealer: Number(row.noPriceDealer), viewer: await userViewer(Number(row.id), idCompany) }
  }

  describe('C12: un interno con casillas distintas por dealer, sobre el núcleo de la lista', () => {
    it('las celdas viajan vacías donde no las ve, el resumen no las suma, y un filtro por Price deja afuera el dealer donde no ve Price', async () => {
      const u = await internalWithMixedPrice()
      const view = await loadWoView(srs, u.viewer, null)
      expect(view.hasMap).toBe(true)
      const dealerIds = [u.priceDealer, u.noPriceDealer]
      const withPrice = woViewFlagsFor(view, u.priceDealer)
      const noPrice = woViewFlagsFor(view, u.noPriceDealer)
      expect([withPrice.viewPrice, noPrice.viewPrice]).toEqual([true, false])

      const day = await todayOf(u.company)
      const now: WoNow = { today: day, now: `${day} 12:00:00` }
      const from = String((await one('SELECT DATE_FORMAT(DATE_SUB(?, INTERVAL 45 DAY), "%Y-%m-%d") AS d', [day], 'la fecha')).d)
      const filter: WorkOrdersFilter = { ...EMPTY_WORK_ORDERS_FILTER, dealerIds, dateFrom: from, dateTo: day }
      const listView = woListViewOf({ view, surveyFilters: false }, dealerIds)

      // La lista, entera, con el mapa y sin el mapa (lo que hay de verdad en la base).
      const all = async (v: Parameters<typeof listCore.list>[3], f = filter) => {
        const out = []
        for (let offset = 0; ; offset += 100) {
          const page = await listCore.list(u.viewer, f, { offset, limit: 100 }, v, now)
          out.push(...page.rows)
          if (!page.hasMore) break
        }
        return out
      }
      const cut = await all(listView)
      const raw = await all({})
      expect(cut.map((r) => r.id)).toEqual(raw.map((r) => r.id))
      const byDealer = (rows: typeof cut, dealer: number) => rows.filter((r) => r.idDealer === dealer)
      expect(byDealer(cut, u.priceDealer).length).toBeGreaterThan(0)
      expect(byDealer(cut, u.noPriceDealer).length).toBeGreaterThan(0)

      // Celda por celda, contra la fila sin recortar y las casillas del dealer de cada WO.
      for (let i = 0; i < cut.length; i++) {
        const row = cut[i]
        const original = raw[i]
        const flags = woViewFlagsFor(view, row.idDealer)
        const where = { wo: row.id, dealer: row.idDealer }
        expect({ ...where, total: row.total }).toEqual({ ...where, total: flags.viewPrice ? original.total : null })
        expect({ ...where, ro: row.ro }).toEqual({ ...where, ro: flags.viewRo ? original.ro : null })
        expect({ ...where, po: row.po }).toEqual({ ...where, po: flags.viewPo ? original.po : null })
        expect({ ...where, tag: row.tag }).toEqual({ ...where, tag: flags.viewTag ? original.tag : null })
        expect({ ...where, stock: row.stockNumber }).toEqual({ ...where, stock: flags.viewStock ? original.stockNumber : null })
        expect({ ...where, sp: row.salesperson, sm: row.salesman, tech: row.technician, sa: row.advisor }).toEqual(
          flags.viewSalesman ? { ...where, sp: original.salesperson, sm: original.salesman, tech: original.technician, sa: original.advisor } : { ...where, sp: null, sm: null, tech: null, sa: null },
        )
        expect({ ...where, worked: row.workedTime, spot: row.hasSpot }).toEqual(flags.viewAge ? { ...where, worked: original.workedTime, spot: original.hasSpot } : { ...where, worked: '', spot: false })
      }
      expect(byDealer(cut, u.noPriceDealer).every((r) => r.total === null)).toBe(true)
      expect(byDealer(cut, u.priceDealer).some((r) => (r.total ?? 0) > 0)).toBe(true)

      // Resumen: cuenta todas; suma solo las del dealer donde ve Price (con una consulta aparte).
      const summary = await listCore.summary(u.viewer, filter, listView, now)
      const cents = (v: number | null) => Math.round((v ?? 0) * 100)
      expect(summary.count).toBe(raw.length)
      expect(cents(summary.total)).toBe(byDealer(raw, u.priceDealer).reduce((sum, r) => sum + cents(r.total), 0))
      const full = await listCore.summary(u.viewer, filter, {}, now)
      expect(cents(full.total)).toBeGreaterThan(cents(summary.total))
      // Si no ve el total en ningún dealer elegido: nulo.
      const hidden: WoView = { hasMap: true, fallback: view.fallback, byDealer: Object.fromEntries(dealerIds.map((d) => [d, { ...woViewFlagsFor(view, d), viewTotal: false }])) }
      expect((await listCore.summary(u.viewer, filter, woListViewOf({ view: hidden, surveyFilters: false }, dealerIds), now)).total).toBeNull()

      // §16 M7: con el filtro Price puesto, no sale ninguna WO del dealer donde no ve Price, aunque tenga ese precio.
      const priceOf = async (dealer: number) =>
        one(
          `SELECT t.price AS price FROM (
              SELECT (SELECT SUM(isr.price) FROM INVOICE_SERVICE_REL isr WHERE isr.id_invoice = i.id) AS price
                FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
               WHERE i.id IN (${byDealer(raw, dealer).map((r) => r.id).join(',')})) t
            WHERE t.price > 0 GROUP BY t.price ORDER BY COUNT(*) DESC, t.price LIMIT 1`,
          [],
          `un precio entre las WO del dealer ${dealer}`,
        ).then((r) => Number(r.price))
      const hiddenPrice = await priceOf(u.noPriceDealer)
      const withFilter = { ...filter, price: hiddenPrice }
      const unrestricted = await all({}, withFilter)
      expect(byDealer(unrestricted, u.noPriceDealer).length).toBeGreaterThan(0)
      const restricted = await all(listView, withFilter)
      expect(byDealer(restricted, u.noPriceDealer)).toEqual([])
      expect(restricted.map((r) => r.id)).toEqual(byDealer(unrestricted, u.priceDealer).map((r) => r.id))
      expect((await listCore.summary(u.viewer, withFilter, listView, now)).count).toBe(restricted.length)

      // §15: eligiendo solo el dealer donde no ve Price, el filtro Price se ignora (nadie averigua un precio filtrando).
      const onlyHidden = { ...filter, dealerIds: [u.noPriceDealer] }
      const ignoredView = woListViewOf({ view, surveyFilters: false }, [u.noPriceDealer])
      const ignored = await all(ignoredView, { ...onlyHidden, price: hiddenPrice })
      expect(ignored.map((r) => r.id)).toEqual((await all(ignoredView, onlyHidden)).map((r) => r.id))
      // Y el total de ese dealer no suma nada: cero si ahí ve el total, nulo si tampoco ve el total.
      expect((await listCore.summary(u.viewer, { ...onlyHidden, price: hiddenPrice }, ignoredView, now)).total).toBe(noPrice.viewTotal ? 0 : null)
      console.info(`C12: usuario ${u.idUsuario}, dealer con Price ${u.priceDealer} (${byDealer(raw, u.priceDealer).length} WO), sin Price ${u.noPriceDealer} (${byDealer(raw, u.noPriceDealer).length} WO)`)
    })
  })
})
