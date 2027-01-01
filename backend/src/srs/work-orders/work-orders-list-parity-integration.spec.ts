/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Paridad de la lista de Work Orders contra legacy, sobre la copia local (plans/plan-wo-v0-e1-lista, C2). Solo lee.
 *
 * Para una matriz de filtros y de usuarios reales (buscados por condición: Admin General, Admin Company, interno con
 * `RESTRICTION_DEALER_V2`, interno con Quick WO, interno al que L-048 le esconde WO), compara **los ids en orden, la
 * cantidad y el total** que devuelve el núcleo de Nest (`WorkOrdersListCore`, recorriendo todas las tandas) contra la
 * consulta de legacy **escrita acá aparte**: `legacyQuery` es un pasaje a mano de `api.datatable.php:73-201`,
 * `InvoiceService::load` e `InvoiceDao::getWhere`, con los valores pegados al texto como hace PHP (copiado de
 * `plans/plan-wo-v0-e1-lista/hechos/01-consulta-lista.md` §3). No comparte nada con `work-orders-list-sql.ts`.
 *
 * Las diferencias a propósito están en `EXPECTED_DIFFERENCES`; cualquier otra hace fallar la prueba. Además: la puerta
 * por HTTP (`POST /api/srs/work-orders/list` y `/summary`).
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
import { SrsAuthContextService } from 'src/srs/auth/srs-auth-context.service'
import { localCopy } from 'src/testing/local-copy'
import { SELECT_DEALER_MESSAGE } from './dto/work-orders-list.dto'
import { WorkOrdersListCore } from './service/work-orders-list.core'
import { SrsWorkOrdersModule } from './srs-work-orders.module'
import { EMPTY_WORK_ORDERS_FILTER, WorkOrdersFilter } from './work-orders-list-sql'
import type { WoNow } from './work-orders-time'
import { WoViewer, loadWoViewer } from './work-orders-viewer'

localCopy()

/**
 * Las diferencias con legacy que esta prueba admite, y cómo las trata. Son las de §7.2 del plan que cambian un resultado
 * (las demás —proveedor de la sesión, alcance siempre, sin «All», columnas que no se piden— no cambian qué WO salen).
 */
const EXPECTED_DIFFERENCES = [
  {
    id: 'D-F',
    what: 'Rango semiabierto: legacy deja entrar la WO creada a las 00:00:00 exactas del día siguiente al fin del rango (o a «hoy»).',
    how: 'Las WO que legacy trae de más tienen que tener esa hora exacta; se descuentan de la lista, la cantidad y el total.',
  },
  {
    id: 'D-A',
    what: 'RO# / PO# / TAG#: legacy compara sin comillas (como número); PRO compara el texto exacto.',
    how: 'Las WO que legacy trae de más tienen que tener un valor distinto como texto e igual como número; con letras legacy da error y se compara contra el texto entre comillas.',
  },
  {
    id: 'D-E',
    what: '«Hoy» es un parámetro (Nueva York), no el reloj de PHP.',
    how: 'Las dos consultas reciben el mismo «hoy», buscado en la copia.',
  },
  {
    id: 'DIF-8',
    what: 'Approved / Inspected con «services added»: legacy deja el valor sin enlazar (error); PRO lo aplica.',
    how: 'La consulta de legacy de acá lleva el valor pegado al texto, que es lo que el filtro quiso decir.',
  },
  {
    id: 'M1',
    what: 'idCar (clic en el VIN) no existe en la lista de legacy: en PRO filtra por el auto, sin vista por defecto, fechas ni panel.',
    how: 'La consulta de legacy de acá lleva `i.id_car` y no agrega la vista por defecto.',
  },
  {
    id: 'CERO',
    what: 'RO# / PO# / TAG# en cero: legacy no manda el filtro; PRO tampoco lo aplica.',
    how: 'No es diferencia: está para que conste que se copió.',
  },
] as const

type LegacyUser = {
  id: number
  idEmpresa: number
  isAdmin: boolean
  isUserDealer: boolean
  /** `$usr->empresa->empresa->isTypeCompany()` */
  sessionIsTypeCompany: boolean
  /** `$usr->contratistaOwner->empresa->isTypeCompany()` */
  ownerIsTypeCompany: boolean
  /** `$usr->getDealersIdWithQuickWo()` */
  quickWoDealersId: string
}

/** Lo que el navegador de legacy le manda a `api.datatable.php` (hechos 01 §1). Todo texto, como en `$_GET`. */
type LegacyRequest = {
  id_dealer: string
  id_car: string
  fecha_desde: string
  fecha_hasta: string
  vin: string
  stock: string
  wo: string
  id_service: string
  is_services_out: string
  id_departments: string
  dynamicWhere: string
  id_author: string
  id_salesman: string
  id_advisor: string
  id_technician: string
  orderBy: string
  without_img: string
  wo_sin_po: string
  wo_sin_ro: string
  wo_sin_stock: string
  wo_is_billed: string
  isUnapprovedWo: string
  deleted_wo: string
  id_workflow: string
  filter_wo_done: string
  filter_survey: string
  filter_survey_ign: string
  filter_survey_text_resp: string
  only_services_added: string
  approved: string
  inspected: string
}

const quote = (v: string) => `'${v.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`

/** Lo que mandaría la pantalla de legacy para este filtro (`app.invoice_main_table.js:263-395`). */
function toLegacyRequest(asked: WorkOrdersFilter, usr: LegacyUser): LegacyRequest {
  // M1: con idCar el front suspende todo el panel y las fechas; lo que queda es el auto (y activas o eliminadas, y el orden).
  const f: WorkOrdersFilter =
    asked.idCar === null ? asked : { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: asked.dealerIds, idCar: asked.idCar, deleted: asked.deleted, vinOrder: asked.vinOrder }
  let dynamicWhere = ''
  if (f.price !== null) dynamicWhere += ` AND EQUAL_INVOICE_PRICE(i.id,'${f.price}')`
  // `dynamic-sql-ignore-cero`: el valor 0 no viaja. Sin comillas, como legacy; con letras daría error (D-A): entre comillas.
  const roPoTag = (column: string, value: string | null) => {
    if (value === null || Number(value) === 0) return ''
    return ` AND i.${column}=${/^\d+$/.test(value) ? value : quote(value)}`
  }
  dynamicWhere += roPoTag('ro', f.ro) + roPoTag('po', f.po) + roPoTag('tag', f.tag)
  return {
    id_dealer: f.dealerIds.join(','),
    id_car: f.idCar === null ? '' : String(f.idCar),
    fecha_desde: f.dateFrom ?? '',
    fecha_hasta: f.dateTo ?? '',
    vin: f.vin ?? '',
    stock: f.stock ?? '',
    wo: f.wo ?? '',
    id_service: f.serviceIds.join(','),
    is_services_out: f.servicesOut ? '1' : '0',
    id_departments: f.departmentIds.join(','),
    dynamicWhere,
    id_author: f.ownWo ? String(usr.id) : '',
    id_salesman: f.salespersonId === null ? '' : String(f.salespersonId),
    id_advisor: f.advisorId === null ? '' : String(f.advisorId),
    id_technician: f.technicianId === null ? '' : String(f.technicianId),
    orderBy: f.vinOrder === 'asc' ? 'c.vin' : f.vinOrder === 'desc' ? 'c.vin DESC' : '',
    without_img: f.attachments === false ? '1' : '',
    wo_sin_po: f.withoutPo ? '1' : '',
    wo_sin_ro: f.withoutRo ? '1' : '',
    wo_sin_stock: f.withoutStock ? '1' : '',
    wo_is_billed: f.paid === true ? '1' : f.paid === false ? '0' : '',
    isUnapprovedWo: f.unapproved ? '1' : '0',
    deleted_wo: f.deleted ? '1' : '0',
    id_workflow: f.statusIds.join(','),
    filter_wo_done: f.dateByCompleted ? '1' : '0',
    filter_survey: f.surveyResponse ? '1' : '0',
    filter_survey_ign: f.surveyIgnored ? '1' : '0',
    filter_survey_text_resp: f.surveyTextResponse ? '1' : '0',
    only_services_added: f.onlyServicesAdded ? '1' : '',
    approved: f.approved === null ? '' : f.approved ? '1' : '0',
    inspected: f.inspected === null ? '' : f.inspected ? '1' : '0',
  }
}

const LEGACY_FROM = `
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
 LEFT JOIN usuarios approvers ON approvers.id_usuario=i.id_approver
 LEFT JOIN usuarios inspect ON inspect.id_usuario=i.id_inspected
 LEFT JOIN PHONE pho ON pho.id=i.id_phone
 LEFT JOIN INVOICE_AUX ia ON ia.ID=i.id
 LEFT JOIN PHONE tech ON tech.id=ia.ID_TECHNICIAN
 LEFT JOIN PHONE advisor ON advisor.id=ia.ID_ADVISOR
 LEFT JOIN usuarios intinspect ON intinspect.id_usuario=ia.id_int_inspected_author `

const LEGACY_COUNT_FROM = `
 FROM INVOICE i
 INNER JOIN CONTRATISTA dealer_prov ON dealer_prov.id=i.id_dealer_provider
 INNER JOIN CONTRATISTA comp_prov ON comp_prov.id=dealer_prov.id_empresa
 INNER JOIN usuarios u ON u.id_usuario=i.id_author
 INNER JOIN DEPARTMENT dpto ON dpto.id=i.id_department
 INNER JOIN CONTRATISTA dealer ON dealer.id=dpto.id_dealer
 INNER JOIN WORKFLOW w ON w.id=i.id_workflow
 INNER JOIN CAR c ON c.id=i.id_car
 LEFT JOIN usuarios approvers ON approvers.id_usuario=i.id_approver
 LEFT JOIN INVOICE_AUX ia ON ia.ID=i.id `

/**
 * `api.datatable.php:73-201` + `InvoiceService::load` + `InvoiceDao::getWhere`, en el mismo orden y con los mismos textos.
 * `hoy` reemplaza a `date("Ymd")` / `date('Y-m-d')` (D-E).
 */
function legacyQuery(r: LegacyRequest, usr: LegacyUser, hoy: string): { where: string; orderBy: string } {
  const hoyYmd = hoy.replace(/-/g, '')
  const filter: Record<string, string> = {}
  const get = (k: string) => filter[k] ?? ''

  // ── api.datatable.php:93-156 ──
  filter.idDealerProvider = String(usr.idEmpresa) // :97, sin `id_dealer_provider` en el pedido
  filter.inspected = r.inspected
  filter.approved = r.approved
  filter.onlyServicesAdded = r.only_services_added
  filter.idDealerIn = r.id_dealer
  filter.idCar = r.id_car
  filter.vin = r.vin
  filter.stockNumberLike = r.stock
  filter.idAuthor = r.id_author
  filter.woLike = r.wo
  filter.idPhone = r.id_salesman
  filter.idAdvisor = r.id_advisor
  filter.idTechnician = r.id_technician
  filter.idDepartmentIn = r.id_departments
  filter.idInvServiceExistsIn = r.id_service
  filter.isServicesOut = r.is_services_out
  filter.isHaveWoImage = r.without_img === '1' ? '0' : ''
  if (get('vin') === '' && get('stockNumber') === '' && r.wo === '') {
    if (r.wo_sin_po === '' && r.wo_sin_ro === '' && r.wo_sin_stock === '') {
      filter.fechaAltaDesde = r.fecha_desde
      filter.fechaAltaHasta = r.fecha_hasta
    } else if (r.fecha_desde !== r.fecha_hasta) {
      filter.fechaAltaDesde = r.fecha_desde
      filter.fechaAltaHasta = r.fecha_hasta
    }
    filter.woSinPo = r.wo_sin_po
    filter.woSinRo = r.wo_sin_ro
    filter.woSinStock = r.wo_sin_stock
    filter.hasSurvey = r.filter_survey
    filter.hasSurveyIgn = r.filter_survey_ign
    filter.hasSurveyTextResponse = r.filter_survey_text_resp
  }
  filter.dynamicWhere = r.dynamicWhere
  filter.isWoBilled = r.wo_is_billed
  filter.woImported = r.wo_is_billed === '0' ? '0' : ''
  filter.isUnapprovedWo = r.isUnapprovedWo
  filter.estado = r.deleted_wo === '1' ? '0' : '1'
  filter.orderBy = r.orderBy
  filter.idWorkflowIn = r.id_workflow

  // ── api.datatable.php:157-183 ──
  if (r.only_services_added !== '1') {
    if (get('vin') === '' && get('stockNumberLike') === '' && r.wo === '' && r.filter_wo_done !== '1') {
      if (r.fecha_desde === '' && r.id_workflow === '') {
        // M1: con `id_car` PRO no aplica la vista por defecto (la lista de legacy nunca manda `id_car`).
        if (r.wo_sin_po === '' && r.wo_sin_ro === '' && r.wo_sin_stock === '' && r.id_car === '') {
          filter.dynamicWhere +=
            ' AND (i.id_workflow IN (5,6,15,16)' +
            ` OR (i.id_workflow=7 AND i.fecha_alta BETWEEN '${hoyYmd}' AND DATE_ADD('${hoyYmd}', INTERVAL 1 DAY) )` +
            ' OR (i.id_workflow=7 AND i.approved=0))'
        }
      } else if (r.fecha_desde !== '') {
        filter.dynamicWhere += ` AND i.fecha_alta BETWEEN '${r.fecha_desde}' AND DATE_ADD('${r.fecha_hasta}', INTERVAL 1 DAY)`
      }
    }
    if (!usr.isUserDealer) {
      const quickWoDealersId = usr.quickWoDealersId
      if (quickWoDealersId !== '') {
        filter.dynamicWhere += ` AND ((dpto.id_dealer NOT IN (${quickWoDealersId}) OR EXISTS (SELECT lis.id FROM INVOICE_SERVICE_REL lis WHERE id_invoice=i.id AND ACCESS_SERVICE_USER(${usr.id}, lis.id_service_invoice, 1, NULL) = 1))) `
      }
    }
  }
  if (!usr.isUserDealer) filter.notShowUntilApprove = '1'

  // ── api.datatable.php:184-201 ──
  const orderBy =
    get('orderBy') +
    (get('orderBy') !== '' ? ',' : '') +
    '(case when i.approved=0 then 0 else 1 end) ' +
    ' , HAS_INVOICE_SEMI_REQ(i.ro,i.po,i.stock_number,i.ro_semi_req,i.po_semi_req,i.stock_semi_req) DESC ' +
    ' , GET_WO_ORDER(i.id_workflow,i.promise_datetime) ' +
    ' , (CASE WHEN i.approved=1 AND (i.id_workflow=6 OR i.id_workflow=15 OR i.id_workflow=5) then i.approved_date END) ' +
    ' ,(case when i.id_workflow=7 then i.fecha_alta end) desc ' +
    ' ,(case when i.id_workflow<>7 then i.fecha_alta end) ' +
    ' , i.wo_nro'
  if (r.filter_wo_done === '1') {
    filter.fechaAltaDesde = ''
    filter.fechaAltaHasta = ''
    filter.idWorkflow = '7'
    filter.idWorkflowIn = ''
    filter.dateLastChgWorkflowDesde = r.fecha_desde === '' ? hoy : r.fecha_desde
    filter.dateLastChgWorkflowHasta = r.fecha_hasta === '' ? hoy : r.fecha_hasta
  } else if (get('idWorkflowIn').includes('7') && get('fechaAltaDesde') === '') {
    filter.dynamicWhere += ` AND ((i.id_workflow=7 AND i.fecha_alta BETWEEN '${hoyYmd}' AND DATE_ADD('${hoyYmd}', INTERVAL 1 DAY)) OR i.id_workflow IN (${get(
      'idWorkflowIn',
    ).replace(/7/g, '-9')})) `
  }

  // ── InvoiceService::load (InvoiceService.php:61-78); el pedido no trae `id_department` ──
  if (!usr.isAdmin) {
    if (usr.sessionIsTypeCompany) {
      filter.dynamicWhere += ` AND EXISTS (SELECT lis.id FROM INVOICE_SERVICE_REL lis INNER JOIN USUARIO_SERVICE_REL usr ON usr.id_service=lis.id_service_invoice AND usr.id_usuario = ${usr.id} WHERE lis.id_invoice=i.id)`
    } else if (!usr.ownerIsTypeCompany && !usr.sessionIsTypeCompany) {
      filter.dynamicWhere += ` AND RESTRICTION_DEALER_V2(${usr.id},dealer.id) `
    }
  }

  // ── InvoiceDao::getWhere (InvoiceDao.php:19-230), con los valores de setValues pegados ──
  let where = ''
  if (get('onlyServicesAdded') !== '1') {
    if (get('woLike') !== '') where += ` AND i.full_nro LIKE ${quote(`%${get('woLike')}%`)} `
    if (Number(get('idCar')) > 0) where += ` AND i.id_car=${Number(get('idCar'))} `
    if (get('vin') !== '') where += ` AND c.vin LIKE ${quote(`%${get('vin')}%`)} `
    if (Number(get('idAuthor')) > 0) where += ` AND i.id_author=${Number(get('idAuthor'))} `
    if (get('stockNumberLike') !== '') where += ` AND i.stock_number LIKE ${quote(`%${get('stockNumberLike')}%`)} `
    if (get('woSinStock') === '1') where += " AND (i.stock_number IS NULL OR i.stock_number='')"
    if (get('woSinPo') === '1') where += " AND (i.po IS NULL or i.po='')"
    if (get('woSinRo') === '1') where += " AND (i.ro IS NULL or i.ro='')"
    if (get('isUnapprovedWo') === '1') where += ' AND i.approved=0 '
    if (get('idInvServiceExistsIn') !== '') {
      if (get('isServicesOut') === '0' || get('isServicesOut') === '') {
        where += ` AND EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr WHERE isr.id_service_invoice IN (${get('idInvServiceExistsIn')}) AND isr.id_invoice=i.id) `
      } else {
        where += ` AND EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr WHERE isr.id_service_invoice NOT IN (${get('idInvServiceExistsIn')}) AND isr.id_invoice=i.id) `
      }
    }
    if (Number(get('idPhone')) > 0) where += ` AND i.id_phone=${Number(get('idPhone'))} `
    if (Number(get('idTechnician')) > 0) where += ` AND ia.ID_TECHNICIAN=${Number(get('idTechnician'))} `
    if (Number(get('idAdvisor')) > 0) where += ` AND ia.ID_ADVISOR=${Number(get('idAdvisor'))} `
    if (get('idDepartmentIn') !== '') where += ` AND i.id_department IN (${get('idDepartmentIn')}) `
    if (Number(get('idWorkflow')) > 0) where += ` AND i.id_workflow=${Number(get('idWorkflow'))} `
    if (get('idWorkflowIn') !== '') where += ` AND i.id_workflow IN (${get('idWorkflowIn')}) `
    if (get('fechaAltaDesde') !== '') where += ` AND i.fecha_alta>=${quote(get('fechaAltaDesde'))} `
    if (get('fechaAltaHasta') !== '') where += ` AND i.fecha_alta<=DATE_ADD(${quote(get('fechaAltaHasta'))}, INTERVAL 1 DAY) `
    if (get('dateLastChgWorkflowDesde') !== '' && get('dateLastChgWorkflowHasta') !== '') {
      where += ` AND i.date_last_chg_workflow BETWEEN ${quote(get('dateLastChgWorkflowDesde'))} AND ${quote(get('dateLastChgWorkflowHasta'))} `
    }
    if (get('woImported') !== '') where += ` AND i.wo_imported=${Number(get('woImported'))} `
    if (get('isHaveWoImage') !== '') where += ` AND i.have_wo_image=${get('isHaveWoImage')}`
    if (get('isWoBilled') === '0') where += ' AND IS_WO_BILLED(i.id)=0'
    else if (get('isWoBilled') === '1') where += ' AND IS_WO_BILLED(i.id)=1'
    if (get('hasSurvey') === '1') {
      where += ' AND EXISTS (SELECT swur.id FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder=i.id AND swur.fecha_submited is not null) '
    }
    if (get('hasSurveyTextResponse') === '1') {
      where +=
        ' AND EXISTS (SELECT swur.id FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder=i.id AND swur.fecha_submited is not null AND EXISTS (SELECT lsq.id FROM SURVEY_QUESTION lsq WHERE lsq.id_survey=swur.id_survey AND lsq.type=2)) '
    }
    if (get('hasSurveyIgn') === '1') {
      where += ' AND EXISTS (SELECT swur.id FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder=i.id AND swur.fecha_ignored is not null) '
    }
  } else {
    where +=
      ' AND EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr ' +
      ' INNER JOIN INVOICE_SERVICE _is ON _is.id = isr.id_service_invoice AND isr.is_readed = 0 AND isr.id_usuario_add_service IS NOT NULL ' +
      ' INNER JOIN DEPARTMENT dp ON dp.id = _is.id_department ' +
      ' WHERE isr.id_invoice=i.id) '
  }
  where += ` AND i.estado=${get('estado')}`
  if (Number(get('idDealerProvider')) > 0) where += ` AND i.id_dealer_provider=${Number(get('idDealerProvider'))} `
  if (get('idDealerIn') !== '') where += ` AND dpto.id_dealer IN (${get('idDealerIn')}) `
  if (Number(get('notShowUntilApprove')) > 0) {
    where +=
      ' AND ((NOT (not_show_until_approve=1 AND approved=0 and IS_USER_EXTERNAL(i.id_author)=1 AND i.id_workflow=15) OR approved IS NULL) AND ((case when (ia.has_delay_associate_service = 1 AND ia.id_work_order_main IS NOT NULL) THEN 1 else 0 end) =0))'
  }
  // DIF-8: en legacy, con «services added», estos dos quedan sin enlazar; acá va el valor.
  if (get('approved') !== '') where += ` AND i.approved=${Number(get('approved'))}`
  if (get('inspected') !== '') where += ` AND i.inspected=${Number(get('inspected'))}`
  where += get('dynamicWhere')
  return { where, orderBy }
}

const cents = (n: unknown) => Math.round(Number(n) * 100)
const addDay = (ymd: string, days: number) => {
  const d = new Date(`${ymd}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

type TestUser = { label: string; idUsuario: number; idCompany: number; viewer: WoViewer; legacy: LegacyUser }
type Case = { name: string; filter: WorkOrdersFilter }
type Fixtures = Awaited<ReturnType<typeof loadFixturesOf>>

/** Datos de la copia para armar los casos de un usuario, buscados por condición entre los dealers que puede elegir. */
async function loadFixturesOf(srs: DataSource, idCompany: number, dealers: number[], today: string) {
  const marks = dealers.map(() => '?').join(',')
  const scope = `i.id_dealer_provider = ? AND dpto.id_dealer IN (${marks})`
  const base = [idCompany, ...dealers]
  const first = async (select: string, cond: string, extraJoin = '', extraParams: unknown[] = []): Promise<Record<string, any> | null> => {
    const rows: Array<Record<string, any>> = await srs.query(
      `SELECT ${select}, DATE(i.fecha_alta) AS day, dpto.id_dealer AS dealer
         FROM INVOICE i
         JOIN DEPARTMENT dpto ON dpto.id = i.id_department
         JOIN CAR c ON c.id = i.id_car
         LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id ${extraJoin}
        WHERE ${scope} AND ${cond}
        ORDER BY i.fecha_alta DESC, i.id DESC LIMIT 1`,
      [...base, ...extraParams],
    )
    return rows[0] ?? null
  }
  const active = 'i.estado = 1'
  return {
    wo: await first('i.id AS id, i.full_nro AS fullNro, c.vin AS vin, i.id_car AS idCar, i.id_department AS idDepartment', `${active} AND CHAR_LENGTH(c.vin) >= 8`),
    stock: await first('i.stock_number AS stock', `${active} AND CHAR_LENGTH(i.stock_number) >= 4`),
    service: await first(
      'isr.id_service_invoice AS idService',
      active,
      'JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id',
    ),
    twoServices: await first(
      'MIN(isr.id_service_invoice) AS idService, COUNT(*) AS n',
      `${active} GROUP BY i.id HAVING COUNT(*) >= 2`,
      'JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i.id',
    ),
    salesperson: await first('i.id_phone AS id', `${active} AND i.id_phone > 0`),
    advisor: await first('ia.ID_ADVISOR AS id', `${active} AND ia.ID_ADVISOR > 0`),
    technician: await first('ia.ID_TECHNICIAN AS id', `${active} AND ia.ID_TECHNICIAN > 0`),
    price: await first(
      '(SELECT SUM(isr.price) FROM INVOICE_SERVICE_REL isr WHERE isr.id_invoice = i.id) AS price',
      `${active} AND (SELECT SUM(isr.price) FROM INVOICE_SERVICE_REL isr WHERE isr.id_invoice = i.id) > 0`,
    ),
    roNumber: await first('i.ro AS value', `${active} AND i.ro REGEXP '^[1-9][0-9]*$'`),
    roText: await first('i.ro AS value', `${active} AND i.ro REGEXP '[A-Za-z]' AND i.ro NOT REGEXP '[^A-Za-z0-9]'`),
    po: await first('i.po AS value', `${active} AND i.po REGEXP '^[1-9][0-9]*$'`),
    tag: await first('i.tag AS value', `${active} AND i.tag REGEXP '^[1-9][0-9]*$'`),
    approved: await first('i.id AS id', `${active} AND i.approved = 1`),
    unapproved: await first('i.id AS id', `${active} AND i.approved = 0`),
    inspected: await first('i.id AS id', `${active} AND i.inspected = 1`),
    inspectionPending: await first('i.id AS id', `${active} AND i.inspected = -1`),
    deleted: await first('i.id AS id', 'i.estado = 0'),
    withPhoto: await first('i.id AS id', `${active} AND i.have_wo_image > 0`),
    withoutPo: await first('i.id AS id', `${active} AND (i.po IS NULL OR i.po = '')`),
    completed: await first('i.id AS id, i.date_last_chg_workflow AS doneDate', `${active} AND i.id_workflow = 7 AND i.date_last_chg_workflow IS NOT NULL`),
    paid: await first('i.id AS id', `${active} AND i.fecha_alta >= DATE_SUB(?, INTERVAL 90 DAY) AND IS_WO_BILLED(i.id) = 1`, '', [today]),
    surveyResponse: await first('i.id AS id', `${active} AND EXISTS (SELECT 1 FROM SURVEY_WO_USER_REL s WHERE s.id_workorder = i.id AND s.fecha_submited IS NOT NULL)`),
    surveyIgnored: await first('i.id AS id', `${active} AND EXISTS (SELECT 1 FROM SURVEY_WO_USER_REL s WHERE s.id_workorder = i.id AND s.fecha_ignored IS NOT NULL)`),
    servicesAdded: await first(
      'i.id AS id, i.id_workflow AS status, i.approved AS approved',
      `${active} AND EXISTS (SELECT 1 FROM INVOICE_SERVICE_REL r JOIN INVOICE_SERVICE s ON s.id = r.id_service_invoice JOIN DEPARTMENT d ON d.id = s.id_department
                              WHERE r.id_invoice = i.id AND r.is_readed = 0 AND r.id_usuario_add_service IS NOT NULL)`,
    ),
  }
}

/** La matriz de filtros para un usuario. `main` = sus dealers de siempre; cada dato de la copia trae el dealer y el día de su WO. */
function buildCases(fx: Fixtures, main: number[], today: string, idUsuarioOwn: { day: string; dealer: number } | null, full: boolean): Case[] {
  const cases: Case[] = []
  const of = (name: string, patch: Partial<WorkOrdersFilter>, dealerIds = main) =>
    cases.push({ name, filter: { ...EMPTY_WORK_ORDERS_FILTER, dealerIds, ...patch } })
  const week = { dateFrom: addDay(today, -6), dateTo: today }
  const oneDay = { dateFrom: today, dateTo: today }
  /** Un filtro solo (con la vista por defecto de legacy) y con el día de una WO que lo cumple (así no da vacío). */
  const both = (name: string, patch: Partial<WorkOrdersFilter>, at: { day: string; dealer: number } | null) => {
    of(`${name}`, patch)
    if (at) of(`${name} + el día de una WO que lo cumple`, { ...patch, dateFrom: String(at.day), dateTo: String(at.day) }, [Number(at.dealer)])
  }

  // Lo que mira el alcance por usuario: va para todos los usuarios.
  of('vista por defecto (L-044)', {})
  of('rango de una semana (L-022)', week)
  of('rango de un día', oneDay)
  of('Status Completed sin fechas (L-021)', { statusIds: [7] })
  of('Status In Transit', { statusIds: [15] })
  of('Deleted WO (L-037)', { deleted: true })
  of('Deleted WO + rango', { deleted: true, ...week })
  of('services added (L-120)', { onlyServicesAdded: true })
  // Los casos armados con una WO de la copia suman el dealer de esa WO a los elegidos.
  const plus = (at: { dealer: unknown } | null) => (at ? [...new Set([...main, Number(at.dealer)])] : main)
  const withWo = plus(fx.wo as any)
  if (fx.servicesAdded) of('services added, con el dealer de una WO que los tiene', { onlyServicesAdded: true }, plus(fx.servicesAdded as any))
  if (fx.wo) {
    of('VIN (L-015)', { vin: String(fx.wo.vin).slice(-8) }, withWo)
    of('idCar: clic en el VIN (M1)', { idCar: Number(fx.wo.idCar) }, withWo)
    of('idCar con otros filtros puestos: no rigen (M1)', { idCar: Number(fx.wo.idCar), statusIds: [5], ...oneDay, dateByCompleted: true, onlyServicesAdded: true }, withWo)
  }
  if (!full) return cases

  // ── Status ──
  for (const status of [5, 6, 16]) of(`Status ${status}`, { statusIds: [status] })
  of('Status In Process + Completed (L-021 con otros)', { statusIds: [6, 7] })
  of('Status Completed + rango (L-020)', { statusIds: [7], ...week })
  of('todos los Status + rango', { statusIds: [15, 5, 6, 7, 16], ...week })

  // ── VIN, WO#, Stock# y lo que apagan (L-019) ──
  if (fx.wo) {
    const vin = String(fx.wo.vin).slice(-8)
    of('VIN + rango: las fechas no rigen (L-019)', { vin, ...oneDay })
    of('VIN + Completed: «Completed sin fechas» sigue (L-021)', { vin, statusIds: [7] })
    of('VIN + Completed + rango', { vin, statusIds: [7], ...week })
    of('VIN + sin PO/RO/Stock y encuestas: no rigen (L-019)', { vin, withoutPo: true, withoutRo: true, withoutStock: true, surveyResponse: true })
    of('VIN + Filter Date by Completed: sigue filtrando por VIN (L-038)', { vin, dateByCompleted: true, ...week })
    of('VIN corto (4 caracteres) + semana', { vin: String(fx.wo.vin).slice(-4), ...week })
    of('WO # (L-018)', { wo: String(fx.wo.fullNro) }, withWo)
    of('WO # parcial + rango: las fechas no rigen', { wo: String(fx.wo.fullNro).slice(0, -1), ...oneDay })
    of('orden por VIN ascendente (L-016)', { vinOrder: 'asc', ...week })
    of('orden por VIN descendente (L-016)', { vinOrder: 'desc', ...week })
    of('orden por VIN + vista por defecto', { vinOrder: 'desc' })
    of('Department (L-023)', { departmentIds: [Number(fx.wo.idDepartment)] })
    of('Department + el día de su WO', { departmentIds: [Number(fx.wo.idDepartment)], dateFrom: String(fx.wo.day), dateTo: String(fx.wo.day) }, withWo)
  }
  if (fx.stock) {
    const stock = String(fx.stock.stock)
    of('Stock # (L-017)', { stock }, plus(fx.stock as any))
    of('Stock # + rango: rigen las fechas (L-019)', { stock: stock.slice(0, 3), ...week })
    of('Stock # + sin PO: rige (L-019)', { stock: stock.slice(0, 2), withoutPo: true, ...week })
    of('Stock # + sin PO + un solo día: sin fechas (L-039)', { stock: stock.slice(0, 2), withoutPo: true, ...oneDay }, [Number(fx.stock.dealer)])
  }

  // ── Services ──
  if (fx.service) {
    const at = fx.service
    both('Services (L-025)', { serviceIds: [Number(at.idService)] }, at as any)
    of('Services + semana', { serviceIds: [Number(at.idService)], ...week })
    if (fx.wo) of('Department + Service + semana', { departmentIds: [Number(fx.wo.idDepartment)], serviceIds: [Number(at.idService)], ...week })
  }
  if (fx.twoServices) {
    both('Filtering Out services (L-026)', { serviceIds: [Number(fx.twoServices.idService)], servicesOut: true }, fx.twoServices as any)
  }
  of('Filtering Out sin servicios marcados: no agrega nada', { servicesOut: true, ...oneDay })

  // ── SP / SA / Tech, Price, RO#, PO#, TAG# ──
  if (fx.salesperson) both('Salesperson (L-028)', { salespersonId: Number(fx.salesperson.id) }, fx.salesperson as any)
  if (fx.advisor) both('Service Advisor (L-028)', { advisorId: Number(fx.advisor.id) }, fx.advisor as any)
  if (fx.technician) both('Technician (L-028)', { technicianId: Number(fx.technician.id) }, fx.technician as any)
  if (fx.price) both('Price (L-029)', { price: Number(fx.price.price) }, fx.price as any)
  if (fx.roNumber) both('RO # numérico (L-030, D-A)', { ro: String(fx.roNumber.value) }, fx.roNumber as any)
  if (fx.roText) both('RO # con letras (L-030, D-A)', { ro: String(fx.roText.value) }, fx.roText as any)
  if (fx.po) both('PO # (L-030, D-A)', { po: String(fx.po.value) }, fx.po as any)
  if (fx.tag) both('TAG # (L-030, D-A)', { tag: String(fx.tag.value) }, fx.tag as any)
  of('RO # en cero: legacy no lo manda', { ro: '0', ...oneDay })

  // ── Approved / Inspected ──
  both('Approved (L-031)', { approved: true }, fx.approved as any)
  both('Unapproved del combo (L-031)', { approved: false }, fx.unapproved as any)
  both('Inspected Approved (L-031)', { inspected: true }, fx.inspected as any)
  of('Inspected Unapproved (L-031) + semana', { inspected: false, ...week })

  // ── Casillas ──
  both('Own WO (L-034)', { ownWo: true }, idUsuarioOwn)
  both('WO without photo (L-035)', { attachments: false }, fx.wo as any)
  both('Unapproved WO (L-036)', { unapproved: true }, fx.unapproved as any)
  if (fx.deleted) of('Deleted WO + el día de una eliminada', { deleted: true, dateFrom: String(fx.deleted.day), dateTo: String(fx.deleted.day) }, [Number(fx.deleted.dealer)])
  of('Paid (L-041) + semana', { paid: true, ...week })
  of('Unpaid (L-041) + semana', { paid: false, ...week })
  both('Paid (L-041)', { paid: true }, fx.paid as any)
  of('Unpaid (L-041)', { paid: false })

  // ── Filter Date by Completed (L-038) ──
  of('Filter Date by Completed sin rango: hoy', { dateByCompleted: true })
  of('Filter Date by Completed + rango', { dateByCompleted: true, ...week })
  of('Filter Date by Completed + Status: el Status no rige', { dateByCompleted: true, statusIds: [15, 6], ...week })
  if (fx.completed?.doneDate) {
    const done = String(fx.completed.doneDate).slice(0, 10)
    of('Filter Date by Completed + el día de Done de una WO', { dateByCompleted: true, dateFrom: done, dateTo: done }, [Number(fx.completed.dealer)])
    of('Filter Date by Completed + sin PO + Department', { dateByCompleted: true, dateFrom: done, dateTo: done, withoutPo: true })
  }

  // ── Sin PO / RO / Stock (L-039). Sin fechas no hay vista por defecto: toda la historia, de un solo dealer. ──
  const light = fx.withoutPo ? [Number(fx.withoutPo.dealer)] : main.slice(0, 1)
  of('WO without PO # + semana', { withoutPo: true, ...week })
  of('WO without RO # + semana', { withoutRo: true, ...week })
  of('WO without Stock # + semana', { withoutStock: true, ...week })
  of('WO without PO # + un solo día (L-039: solo DW-3)', { withoutPo: true, ...oneDay })
  of('WO without PO # y RO # + Status + semana', { withoutPo: true, withoutRo: true, statusIds: [6, 7], ...week })
  of('WO without PO # + Completed + un solo día (L-021 + L-039)', { withoutPo: true, statusIds: [7], ...oneDay })
  of('WO without Stock # sin fechas + In Process (un dealer)', { withoutStock: true, statusIds: [6] }, light)

  // ── Encuestas (L-040) ──
  both('Survey response (L-040)', { surveyResponse: true }, fx.surveyResponse as any)
  both('Survey ignored (L-040)', { surveyIgnored: true }, fx.surveyIgnored as any)
  both('Survey text response (L-040)', { surveyTextResponse: true }, fx.surveyResponse as any)

  // ── «services added» (L-120): reemplaza casi todo ──
  of('services added + rango y filtros de la rama A: no rigen', { onlyServicesAdded: true, ...oneDay, vin: 'ZZZZ', statusIds: [15], attachments: false })
  of('services added + Completed: «Completed sin fechas» sigue', { onlyServicesAdded: true, statusIds: [7] })
  of('services added + Completed y otros Status', { onlyServicesAdded: true, statusIds: [5, 6, 7, 15, 16] }, plus(fx.servicesAdded as any))
  if (fx.servicesAdded && Number(fx.servicesAdded.status) !== 7) {
    of('services added + Completed y el Status de una WO que los tiene', { onlyServicesAdded: true, statusIds: [7, Number(fx.servicesAdded.status)] }, plus(fx.servicesAdded as any))
  }
  of('services added + Approved (DIF-8)', { onlyServicesAdded: true, approved: true })
  of('services added + Unapproved (DIF-8)', { onlyServicesAdded: true, approved: false })
  of('services added + Deleted', { onlyServicesAdded: true, deleted: true })
  of('services added + Filter Date by Completed: no rige', { onlyServicesAdded: true, dateByCompleted: true })
  if (fx.price) of('services added + Price (va igual)', { onlyServicesAdded: true, price: Number(fx.price.price) })
  return cases
}

describe('Lista de Work Orders — paridad con legacy sobre la copia local (solo lee)', () => {
  jest.setTimeout(3_600_000)
  let moduleRef: TestingModule
  let app: INestApplication
  let url: string
  let srs: DataSource
  let core: WorkOrdersListCore
  let auth: SrsAuthContextService
  const env = process.env.NODE_ENV

  /** Casos que dieron alguna WO, para comprobar al final que la matriz no comparó vacío contra vacío. */
  const nonEmpty = new Map<string, number>()
  const ran: string[] = []

  const one = async <T = Record<string, any>>(sql: string, params: unknown[], missing: string): Promise<T> => {
    const rows: T[] = await srs.query(sql, params)
    if (!rows.length) throw new Error(`La copia local no tiene ${missing}`)
    return rows[0]
  }
  const ids = (rows: Array<Record<string, unknown>>, key = 'id') => rows.map((r) => Number(r[key]))

  /** El usuario como lo ve cada lado: el `WoViewer` de Nest (con el contexto real) y lo que legacy lee, leído acá aparte. */
  const userOf = async (label: string, idUsuario: number, idCompany: number): Promise<TestUser> => {
    const ctx = await auth.resolveContext(idUsuario, null)
    const viewer = await loadWoViewer(srs, ctx, idCompany)
    const u = await one(
      `SELECT u.id_rol AS idRol, IS_USER_DEALER(u.id_usuario) AS isUserDealer, oe.type AS ownerParentType,
              (SELECT COUNT(*) FROM USUARIO_ROL_REL x WHERE x.id_usuario = u.id_usuario AND x.id_rol = 2) AS adminCompanyRels
         FROM usuarios u
         LEFT JOIN CONTRATISTA o ON o.id = u.id_contratista_owner
         LEFT JOIN CONTRATISTA oe ON oe.id = o.id_empresa
        WHERE u.id_usuario = ?`,
      [idUsuario],
      `el usuario ${idUsuario}`,
    )
    const empresa = await one(`SELECT p.type AS parentType FROM CONTRATISTA c LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa WHERE c.id = ?`, [idCompany], `la empresa ${idCompany}`)
    // `RolDao::loadRolRel` con `idUsuario` (filas con `ROL.estado = 1`) y `Usuario::getDealersIdWithQuickWo`.
    const quick: Array<{ id: unknown }> = await srs.query(
      `SELECT rr.id_dealer_asigned AS id FROM USUARIO_ROL_REL rr
        INNER JOIN usuarios u ON u.id_usuario = rr.id_usuario INNER JOIN ROL r ON r.id_rol = rr.id_rol
        LEFT JOIN CONTRATISTA dealer ON dealer.id = rr.id_dealer_asigned
        WHERE r.estado = 1 AND rr.id_usuario = ? AND rr.has_quick_wo = 1 AND rr.id_dealer_asigned > 0
        ORDER BY r.tipo, rr.id_dealer_asigned`,
      [idUsuario],
    )
    const isUserDealer = Number(u.isUserDealer) === 1
    return {
      label,
      idUsuario,
      idCompany,
      viewer,
      legacy: {
        id: idUsuario,
        idEmpresa: idCompany,
        isAdmin: Number(u.idRol) === 1 || Number(u.adminCompanyRels) > 0,
        isUserDealer,
        sessionIsTypeCompany: Number(empresa.parentType) === 1,
        ownerIsTypeCompany: Number(u.ownerParentType) === 1,
        quickWoDealersId: isUserDealer ? '' : ids(quick).join(','),
      },
    }
  }

  /** «Hoy» para una empresa: el último día de la copia con movimiento de verdad (D-E: no el reloj). */
  const todayOf = async (idCompany: number): Promise<string> => {
    const row = await one(
      `SELECT DATE(i.fecha_alta) AS day FROM INVOICE i
        WHERE i.id_dealer_provider = ? AND i.estado = 1 GROUP BY DATE(i.fecha_alta) HAVING COUNT(*) >= 20 ORDER BY day DESC LIMIT 1`,
      [idCompany],
      `un día con al menos 20 WO de la empresa ${idCompany}`,
    )
    return String(row.day).slice(0, 10)
  }

  /** Los dealers con más WO en los 30 días anteriores a «hoy», de entre los que se pasan (o todos los de la empresa). */
  const busiestDealers = async (idCompany: number, today: string, limit: number, among?: number[]): Promise<number[]> => {
    const rows: Array<{ id: unknown }> = await srs.query(
      `SELECT d.id_dealer AS id FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
        WHERE i.id_dealer_provider = ? AND i.fecha_alta >= DATE_SUB(?, INTERVAL 30 DAY) AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY)
          ${among ? `AND d.id_dealer IN (${among.map(() => '?').join(',')})` : ''}
        GROUP BY d.id_dealer ORDER BY COUNT(*) DESC, d.id_dealer LIMIT ?`,
      [idCompany, today, today, ...(among ?? []), limit],
    )
    return ids(rows)
  }

  /** Toda la lista de Nest: todas las tandas, y el resumen. */
  const nestAll = async (user: TestUser, filter: WorkOrdersFilter, now: WoNow) => {
    const summary = await core.summary(user.viewer, filter, {}, now)
    // Tandas de 100 (el máximo de la pantalla); con miles de WO, de 5.000, para que la prueba termine.
    const limit = summary.count > 3000 ? 5000 : 100
    const out: number[] = []
    let rowsTotal = 0
    let pages = 0
    for (let offset = 0; ; offset += limit) {
      const page = await core.list(user.viewer, filter, { offset, limit }, {}, now)
      expect(page.rows.length).toBeLessThanOrEqual(limit)
      pages++
      for (const row of page.rows) {
        out.push(row.id)
        rowsTotal += cents(row.total)
      }
      if (!page.hasMore) break
      expect(page.rows.length).toBe(limit)
    }
    return { ids: out, rowsTotal, summary, pages }
  }

  const legacyAll = async (user: TestUser, filter: WorkOrdersFilter, today: string) => {
    const q = legacyQuery(toLegacyRequest(filter, user.legacy), user.legacy, today)
    const rows: Array<{ id: unknown; total: unknown; fecha_alta: unknown; ro: unknown; po: unknown; tag: unknown }> = await srs.query(
      `SELECT i.id, GET_TOTAL_BY_INVOICE(i.id,0) total, i.fecha_alta, i.ro, i.po, i.tag ${LEGACY_FROM} WHERE 1 ${q.where} ORDER BY ${q.orderBy}, i.id`,
    )
    const count: Array<{ cant: unknown }> = await srs.query(`SELECT COUNT(*) cant ${LEGACY_COUNT_FROM} WHERE 1 ${q.where}`)
    return { rows, count: Number(count[0].cant) }
  }

  /** Compara un caso. Lo que legacy trae de más tiene que ser una diferencia de la lista (`EXPECTED_DIFFERENCES`). */
  const compare = async (user: TestUser, c: Case, today: string) => {
    const now: WoNow = { today, now: `${today} 12:00:00` }
    const legacy = await legacyAll(user, c.filter, today)
    const nest = await nestAll(user, c.filter, now)
    const where = `${user.label} — ${c.name}`

    expect({ where, countByShortFrom: legacy.count }).toEqual({ where, countByShortFrom: legacy.rows.length })

    const nestSet = new Set(nest.ids)
    const extra = legacy.rows.filter((r) => !nestSet.has(Number(r.id)))
    // D-F: la medianoche exacta del día siguiente al fin del rango, o a «hoy».
    const midnights = new Set([`${addDay(today, 1)} 00:00:00`, ...(c.filter.dateTo ? [`${addDay(c.filter.dateTo, 1)} 00:00:00`] : [])])
    // D-A: igual como número, distinto como texto.
    const numericTwin = (r: (typeof extra)[number]) =>
      (['ro', 'po', 'tag'] as const).some((k) => {
        const asked = c.filter[k]
        return asked !== null && /^\d+$/.test(asked) && String(r[k]) !== asked && Number.parseFloat(String(r[k])) === Number(asked)
      })
    const unexplained = extra.filter((r) => !midnights.has(String(r.fecha_alta)) && !numericTwin(r))
    expect({ where, unexplainedLegacyOnly: ids(unexplained) }).toEqual({ where, unexplainedLegacyOnly: [] })

    const extraIds = new Set(ids(extra))
    const expected = legacy.rows.filter((r) => !extraIds.has(Number(r.id)))
    // Los ids, en orden.
    expect({ where, ids: nest.ids }).toEqual({ where, ids: ids(expected) })
    // La cantidad y el total de todo el filtro.
    const expectedTotal = expected.reduce((a, r) => a + cents(r.total), 0)
    expect({ where, count: nest.summary.count, total: cents(nest.summary.total), rowsTotal: nest.rowsTotal }).toEqual({
      where,
      count: expected.length,
      total: expectedTotal,
      rowsTotal: expectedTotal,
    })

    ran.push(where)
    if (expected.length > 0) nonEmpty.set(c.name, (nonEmpty.get(c.name) ?? 0) + 1)
    return { count: expected.length, extra: extra.length, pages: nest.pages }
  }

  const runMatrix = async (user: TestUser, cases: Case[], today: string) => {
    const report: string[] = []
    for (const c of cases) {
      const res = await compare(user, c, today)
      report.push(`${c.name}: ${res.count} WO${res.extra ? ` (+${res.extra} solo en legacy, diferencia esperada)` : ''}, ${res.pages} tanda(s)`)
    }
    return report
  }

  const ownWoOf = async (user: TestUser, dealers: number[], today: string) => {
    const rows: Array<Record<string, any>> = await srs.query(
      `SELECT DATE(i.fecha_alta) AS day, d.id_dealer AS dealer FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
        WHERE i.id_dealer_provider = ? AND i.id_author = ? AND i.estado = 1 AND d.id_dealer IN (${dealers.map(() => '?').join(',')})
          AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY) ORDER BY i.fecha_alta DESC LIMIT 1`,
      [user.idCompany, user.idUsuario, ...dealers, today],
    )
    return rows[0] ? { day: String(rows[0].day).slice(0, 10), dealer: Number(rows[0].dealer) } : null
  }

  const PROVIDER = `c.estado = 1 AND c.tipo_empresa = 1 AND COALESCE(p.type, c.type) <> 1`
  let mainCompany: number
  let adminGeneral: number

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
    core = moduleRef.get(WorkOrdersListCore)
    auth = moduleRef.get(SrsAuthContextService)

    adminGeneral = Number(
      (await one('SELECT u.id_usuario AS id FROM usuarios u WHERE u.id_rol = 1 AND u.estado = 1 AND u.is_inactive = 0 ORDER BY u.id_usuario LIMIT 1', [], 'un Admin General activo')).id,
    )
    // La empresa proveedora con más WO en los últimos 90 días de la copia.
    mainCompany = Number(
      (
        await one(
          `SELECT i.id_dealer_provider AS id FROM INVOICE i
             JOIN CONTRATISTA c ON c.id = i.id_dealer_provider LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
            WHERE i.fecha_alta >= DATE_SUB((SELECT MAX(x.fecha_alta) FROM INVOICE x), INTERVAL 90 DAY) AND ${PROVIDER}
            GROUP BY i.id_dealer_provider ORDER BY COUNT(*) DESC LIMIT 1`,
          [],
          'una empresa proveedora con WO recientes',
        )
      ).id,
    )
  }, 300_000)

  afterAll(async () => {
    process.env.NODE_ENV = env
    await app?.close()
    // Para quien lee la salida: qué se comparó.
    console.log(`Paridad de la lista: ${ran.length} comparaciones.\n` + EXPECTED_DIFFERENCES.map((d) => `  ${d.id}: ${d.what}`).join('\n'))
  })

  it('Admin General en la empresa con más WO: la matriz entera', async () => {
    const today = await todayOf(mainCompany)
    const user = await userOf('Admin General', adminGeneral, mainCompany)
    expect(user.legacy.isAdmin).toBe(true)
    const all = await busiestDealers(mainCompany, today, 500)
    const main = all.slice(0, 4)
    expect(main.length).toBeGreaterThan(1)
    const fx = await loadFixturesOf(srs, mainCompany, all, today)
    const report = await runMatrix(user, buildCases(fx, main, today, await ownWoOf(user, all, today), true), today)
    // Además, la vista por defecto y una semana con **todos** los dealers de la empresa.
    report.push(...(await runMatrix(user, [
      { name: 'vista por defecto, todos los dealers', filter: { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: all } },
      { name: 'una semana, todos los dealers', filter: { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: all, dateFrom: addDay(today, -6), dateTo: today } },
    ], today)))
    console.log(`Admin General (usuario ${adminGeneral}), empresa ${mainCompany}, hoy ${today}, dealers ${main.join(',')}:\n  ${report.join('\n  ')}`)
  })

  it('Admin General en las empresas con inspección, con técnico y con encuestas: la matriz entera', async () => {
    // Lo que la empresa con más WO puede no tener: se busca la empresa que más tiene de cada cosa.
    const top = async (what: string, sql: string) => Number((await one(sql, [], what)).id)
    const companies = new Set<number>([
      await top(
        'una empresa con WO inspeccionadas',
        `SELECT i.id_dealer_provider AS id FROM INVOICE i JOIN CONTRATISTA c ON c.id = i.id_dealer_provider LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
          WHERE i.inspected IS NOT NULL AND i.estado = 1 AND ${PROVIDER} GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`,
      ),
      await top(
        'una empresa con WO con técnico',
        `SELECT i.id_dealer_provider AS id FROM INVOICE_AUX ia JOIN INVOICE i ON i.id = ia.ID
           JOIN CONTRATISTA c ON c.id = i.id_dealer_provider LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
          WHERE ia.ID_TECHNICIAN > 0 AND i.estado = 1 AND ${PROVIDER} GROUP BY 1 ORDER BY MAX(i.fecha_alta) DESC LIMIT 1`,
      ),
      await top(
        'una empresa con encuestas contestadas',
        `SELECT i.id_dealer_provider AS id FROM SURVEY_WO_USER_REL s JOIN INVOICE i ON i.id = s.id_workorder
           JOIN CONTRATISTA c ON c.id = i.id_dealer_provider LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
          WHERE s.fecha_submited IS NOT NULL AND i.estado = 1 AND ${PROVIDER} GROUP BY 1 ORDER BY MAX(i.fecha_alta) DESC LIMIT 1`,
      ),
    ])
    companies.delete(mainCompany)
    expect(companies.size).toBeGreaterThan(0)
    for (const idCompany of companies) {
      const today = await todayOf(idCompany)
      const user = await userOf(`Admin General en la empresa ${idCompany}`, adminGeneral, idCompany)
      const all = await busiestDealers(idCompany, today, 500)
      const main = all.slice(0, 4)
      const fx = await loadFixturesOf(srs, idCompany, all, today)
      const report = await runMatrix(user, buildCases(fx, main, today, await ownWoOf(user, all, today), true), today)
      console.log(`Admin General, empresa ${idCompany}, hoy ${today}, dealers ${main.join(',')}:\n  ${report.join('\n  ')}`)
    }
  })

  it('Admin Company: sin alcance por usuario, con L-048', async () => {
    const today = await todayOf(mainCompany)
    const id = Number(
      (
        await one(
          `SELECT u.id_usuario AS id FROM usuarios u
            WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? AND COALESCE(u.id_rol, 0) <> 1
              AND EXISTS (SELECT 1 FROM USUARIO_ROL_REL urr WHERE urr.id_usuario = u.id_usuario AND urr.id_rol = 2)
            ORDER BY u.id_usuario LIMIT 1`,
          [mainCompany],
          `un Admin Company activo de la empresa ${mainCompany}`,
        )
      ).id,
    )
    const user = await userOf('Admin Company', id, mainCompany)
    expect(user.viewer.idRol).toBe(2)
    expect(user.legacy.isAdmin).toBe(true)
    const all = await busiestDealers(mainCompany, today, 500)
    const fx = await loadFixturesOf(srs, mainCompany, all, today)
    const report = await runMatrix(user, buildCases(fx, all.slice(0, 4), today, null, false), today)
    console.log(`Admin Company (usuario ${id}), empresa ${mainCompany}:\n  ${report.join('\n  ')}`)
  })

  it('interno con RESTRICTION_DEALER_V2: la matriz entera, y no ve las WO de un dealer que no tiene', async () => {
    const today = await todayOf(mainCompany)
    // Interno no administrador, sin Quick WO, con entre 2 y 8 dealers asignados que tengan WO recientes.
    const found = await one(
      `SELECT u.id_usuario AS id
         FROM usuarios u
         JOIN USUARIO_ROL_REL rr ON rr.id_usuario = u.id_usuario
         JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1 AND r.tipo = 1
        WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? AND COALESCE(u.id_rol, 0) NOT IN (1, 2)
          AND IS_USER_DEALER(u.id_usuario) = 0
          AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL x WHERE x.id_usuario = u.id_usuario AND (x.id_rol = 2 OR x.has_quick_wo = 1))
          AND EXISTS (SELECT 1 FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
                       WHERE i.id_dealer_provider = u.id_contratista_owner AND d.id_dealer = rr.id_dealer_asigned
                         AND i.fecha_alta >= DATE_SUB(?, INTERVAL 30 DAY) AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY))
        GROUP BY u.id_usuario HAVING COUNT(DISTINCT rr.id_dealer_asigned) BETWEEN 2 AND 8
        ORDER BY COUNT(DISTINCT rr.id_dealer_asigned) DESC, u.id_usuario LIMIT 1`,
      [mainCompany, today, today],
      `un interno no administrador de la empresa ${mainCompany} con varios dealers y sin Quick WO`,
    )
    const user = await userOf('interno con RESTRICTION_DEALER_V2', Number(found.id), mainCompany)
    expect(user.legacy.isAdmin).toBe(false)
    expect(user.legacy.quickWoDealersId).toBe('')
    expect(user.viewer.sessionCompanyIsDealerType).toBe(false)
    expect(user.viewer.ownerCompanyIsDealerType).toBe(false)

    const active = await busiestDealers(mainCompany, today, 500)
    const allowedRows: Array<{ id: unknown; ok: unknown }> = await srs.query(
      `SELECT c.id AS id, RESTRICTION_DEALER_V2(?, c.id) AS ok FROM CONTRATISTA c WHERE c.id IN (${active.map(() => '?').join(',')})`,
      [user.idUsuario, ...active],
    )
    const allowed = active.filter((d) => allowedRows.some((r) => Number(r.id) === d && Number(r.ok) === 1))
    const foreign = active.find((d) => !allowed.includes(d))
    if (allowed.length < 2 || foreign === undefined) throw new Error('La copia local no tiene un interno con dealers propios y un dealer ajeno con WO recientes')

    // Elige también un dealer que no tiene: sus WO no salen, ni en Nest ni en legacy.
    const main = [...allowed.slice(0, 3), foreign]
    const fx = await loadFixturesOf(srs, mainCompany, allowed, today)
    const report = await runMatrix(user, buildCases(fx, main, today, await ownWoOf(user, allowed, today), true), today)

    const now: WoNow = { today, now: `${today} 12:00:00` }
    const week: WorkOrdersFilter = { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: [foreign], dateFrom: addDay(today, -29), dateTo: today }
    expect((await core.summary(user.viewer, week, {}, now)).count).toBe(0)
    const admin = await userOf('Admin General', adminGeneral, mainCompany)
    expect((await core.summary(admin.viewer, week, {}, now)).count).toBeGreaterThan(0)
    console.log(`Interno con RESTRICTION_DEALER_V2 (usuario ${user.idUsuario}), dealers ${allowed.slice(0, 3).join(',')} + ajeno ${foreign}:\n  ${report.join('\n  ')}`)
  })

  it('interno con Quick WO: en esos dealers solo las WO con un servicio que puede crear', async () => {
    const today = await todayOf(mainCompany)
    // El interno con Quick WO al que la regla le saca más WO de la última semana (así la prueba no compara una regla que no corta).
    const candidates: Array<{ id: unknown }> = await srs.query(
      `SELECT u.id_usuario AS id
         FROM usuarios u
         JOIN USUARIO_ROL_REL rr ON rr.id_usuario = u.id_usuario AND rr.has_quick_wo = 1 AND rr.id_dealer_asigned > 0
         JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1
        WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? AND COALESCE(u.id_rol, 0) NOT IN (1, 2)
          AND IS_USER_DEALER(u.id_usuario) = 0
          AND NOT EXISTS (SELECT 1 FROM USUARIO_ROL_REL x WHERE x.id_usuario = u.id_usuario AND x.id_rol = 2)
        GROUP BY u.id_usuario ORDER BY u.id_usuario LIMIT 30`,
      [mainCompany],
    )
    if (!candidates.length) throw new Error(`La copia local no tiene un interno con Quick WO en la empresa ${mainCompany}`)
    const now: WoNow = { today, now: `${today} 12:00:00` }
    let best: { user: TestUser; dealers: number[]; cut: number } | null = null
    for (const cand of candidates) {
      const user = await userOf('interno con Quick WO', Number(cand.id), mainCompany)
      const quick = user.viewer.quickWoDealerIds
      expect(quick.join(',')).toBe(user.legacy.quickWoDealersId)
      const dealers = await busiestDealers(mainCompany, today, 4, quick)
      if (!dealers.length) continue
      const filter: WorkOrdersFilter = { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: dealers, dateFrom: addDay(today, -6), dateTo: today }
      const withRule = (await core.summary(user.viewer, filter, {}, now)).count
      const withoutRule = (await core.summary({ ...user.viewer, quickWoDealerIds: [] }, filter, {}, now)).count
      if (!best || withoutRule - withRule > best.cut) best = { user, dealers, cut: withoutRule - withRule }
    }
    if (!best) throw new Error('Ningún interno con Quick WO tiene WO recientes en sus dealers')
    // La regla tiene que cortar algo: si no, esta prueba no la estaría mirando.
    expect(best.cut).toBeGreaterThan(0)
    const { user, dealers } = best
    // Sus dealers con Quick WO y, si tiene, uno sin Quick WO (donde la regla no rige).
    const others: Array<{ id: unknown }> = await srs.query(
      `SELECT DISTINCT rr.id_dealer_asigned AS id FROM USUARIO_ROL_REL rr JOIN ROL r ON r.id_rol = rr.id_rol AND r.estado = 1
        WHERE rr.id_usuario = ? AND rr.id_dealer_asigned > 0 AND rr.has_quick_wo = 0 ORDER BY rr.id_dealer_asigned`,
      [user.idUsuario],
    )
    const plain = await busiestDealers(mainCompany, today, 1, ids(others).filter((d) => !user.viewer.quickWoDealerIds.includes(d)))
    const main = [...dealers.slice(0, 3), ...plain]
    const fx = await loadFixturesOf(srs, mainCompany, main, today)
    const report = await runMatrix(user, buildCases(fx, main, today, null, false), today)
    console.log(`Interno con Quick WO (usuario ${user.idUsuario}), dealers ${main.join(',')}; la regla le saca ${best.cut} WO de la semana:\n  ${report.join('\n  ')}`)
  })

  it('interno al que L-048 le esconde WO (de un externo sin aprobar, o hija con servicio demorado)', async () => {
    const hiddenA = `i.not_show_until_approve = 1 AND i.approved = 0 AND i.id_workflow = 15 AND IS_USER_EXTERNAL(i.id_author) = 1`
    const hiddenB = `EXISTS (SELECT 1 FROM INVOICE_AUX a WHERE a.ID = i.id AND a.has_delay_associate_service = 1 AND a.id_work_order_main IS NOT NULL)`
    // La empresa proveedora con más WO activas escondidas por cada rama, y un interno suyo (no administrador si hay).
    const pick = async (cond: string, what: string) => {
      const company = await one(
        `SELECT i.id_dealer_provider AS id FROM INVOICE i JOIN CONTRATISTA c ON c.id = i.id_dealer_provider LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
          WHERE i.estado = 1 AND ${cond} AND ${PROVIDER} GROUP BY i.id_dealer_provider ORDER BY COUNT(*) DESC LIMIT 1`,
        [],
        `una empresa con WO activas ${what}`,
      )
      const idCompany = Number(company.id)
      const dealerRows: Array<{ id: unknown }> = await srs.query(
        `SELECT d.id_dealer AS id FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
          WHERE i.estado = 1 AND i.id_dealer_provider = ? AND ${cond} GROUP BY d.id_dealer ORDER BY COUNT(*) DESC LIMIT 4`,
        [idCompany],
      )
      const dealers = ids(dealerRows)
      const candidates: Array<{ id: unknown; admin: unknown }> = await srs.query(
        `SELECT u.id_usuario AS id, EXISTS (SELECT 1 FROM USUARIO_ROL_REL x WHERE x.id_usuario = u.id_usuario AND x.id_rol = 2) AS admin
           FROM usuarios u
          WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? AND COALESCE(u.id_rol, 0) <> 1
            AND IS_USER_DEALER(u.id_usuario) = 0
            AND (EXISTS (SELECT 1 FROM USUARIO_ROL_REL x WHERE x.id_usuario = u.id_usuario AND x.id_rol = 2)
                 OR RESTRICTION_DEALER_V2(u.id_usuario, ?) = 1)
          ORDER BY admin, u.id_usuario LIMIT 1`,
        [idCompany, dealers[0]],
      )
      if (!candidates.length) throw new Error(`La copia local no tiene un interno de la empresa ${idCompany} que vea el dealer ${dealers[0]}`)
      return { idCompany, dealers, idUsuario: Number(candidates[0].id) }
    }

    for (const branch of [
      { cond: hiddenA, what: 'de un externo, In Transit, sin aprobar y con «no mostrar hasta aprobar»', status: 15 },
      { cond: hiddenB, what: 'hijas con servicio asociado demorado', status: null },
    ]) {
      const { idCompany, dealers, idUsuario } = await pick(branch.cond, branch.what)
      const user = await userOf(`interno afectado por L-048 (${branch.what})`, idUsuario, idCompany)
      expect(user.viewer.isUserDealer).toBe(false)
      const today = await todayOf(idCompany)
      const fx = await loadFixturesOf(srs, idCompany, dealers, today)
      const cases = buildCases(fx, dealers, today, null, false)
      // Toda la historia de esos dealers por Status: ahí están las escondidas.
      for (const status of [15, 5, 6, 16]) cases.push({ name: `L-048: Status ${status}, toda la historia`, filter: { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: dealers, statusIds: [status] } })
      const report = await runMatrix(user, cases, today)

      // Y de verdad las esconde: están en la base, cumplen el resto del filtro y no salen.
      const hidden: Array<{ id: unknown; status: unknown }> = await srs.query(
        `SELECT i.id, i.id_workflow AS status FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
          WHERE i.estado = 1 AND i.id_dealer_provider = ? AND d.id_dealer IN (${dealers.map(() => '?').join(',')}) AND ${branch.cond}
          ORDER BY i.id DESC LIMIT 50`,
        [idCompany, ...dealers],
      )
      expect(hidden.length).toBeGreaterThan(0)
      const now: WoNow = { today, now: `${today} 12:00:00` }
      const statuses = [...new Set(hidden.map((h) => Number(h.status)))].filter((s) => s !== 7)
      expect(statuses.length).toBeGreaterThan(0)
      const filter: WorkOrdersFilter = { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: dealers, statusIds: statuses }
      const seen = new Set((await nestAll(user, filter, now)).ids)
      const expectedHidden = hidden.filter((h) => statuses.includes(Number(h.status)))
      expect(expectedHidden.filter((h) => seen.has(Number(h.id)))).toEqual([])
      // A un usuario dealer (`isUserDealer`) la regla no le aplica: las mismas WO sí están en el filtro.
      const asDealer = await core.summary({ ...user.viewer, isUserDealer: true, quickWoDealerIds: [] }, filter, {}, now)
      const asInternal = await core.summary(user.viewer, filter, {}, now)
      expect(asDealer.count).toBeGreaterThan(asInternal.count)
      console.log(`L-048, ${branch.what}: empresa ${idCompany}, usuario ${idUsuario}, dealers ${dealers.join(',')}:\n  ${report.join('\n  ')}`)
    }
  })

  it('la matriz no comparó vacío contra vacío: cada filtro dio WO con algún usuario', () => {
    // Quedan afuera de esta lista, porque en las empresas de la matriz entera la copia no tiene con qué (se comparan igual,
    // vacío contra vacío): «Survey text response» (ninguna encuesta contestada con pregunta de texto), «Survey ignored»,
    // «Inspected Unapproved» y «services added» junto con Completed (todas las WO con servicios agregados sin leer están
    // Completed y no son de «hoy»).
    const names = [
      'vista por defecto (L-044)',
      'rango de una semana (L-022)',
      'Status Completed sin fechas (L-021)',
      'Status In Transit',
      'Deleted WO + rango',
      'services added, con el dealer de una WO que los tiene',
      'VIN (L-015)',
      'idCar: clic en el VIN (M1)',
      'idCar con otros filtros puestos: no rigen (M1)',
      'WO # (L-018)',
      'Stock # (L-017)',
      'Department + el día de su WO',
      'Services (L-025) + el día de una WO que lo cumple',
      'Filtering Out services (L-026) + el día de una WO que lo cumple',
      'Salesperson (L-028) + el día de una WO que lo cumple',
      'Service Advisor (L-028) + el día de una WO que lo cumple',
      'Technician (L-028) + el día de una WO que lo cumple',
      'Price (L-029) + el día de una WO que lo cumple',
      'RO # numérico (L-030, D-A) + el día de una WO que lo cumple',
      'RO # con letras (L-030, D-A) + el día de una WO que lo cumple',
      'PO # (L-030, D-A) + el día de una WO que lo cumple',
      'TAG # (L-030, D-A) + el día de una WO que lo cumple',
      'Approved (L-031) + el día de una WO que lo cumple',
      'Unapproved del combo (L-031) + el día de una WO que lo cumple',
      'Inspected Approved (L-031) + el día de una WO que lo cumple',
      'Own WO (L-034) + el día de una WO que lo cumple',
      'WO without photo (L-035) + el día de una WO que lo cumple',
      'Unapproved WO (L-036) + el día de una WO que lo cumple',
      'Paid (L-041) + el día de una WO que lo cumple',
      'Unpaid (L-041) + semana',
      'Filter Date by Completed + el día de Done de una WO',
      'WO without PO # + semana',
      'WO without RO # + semana',
      'WO without Stock # + semana',
      'Survey response (L-040) + el día de una WO que lo cumple',
      'orden por VIN ascendente (L-016)',
    ]
    expect(names.filter((n) => !nonEmpty.has(n))).toEqual([])
  })

  /** No existen en legacy: se comparan contra las mismas WO sin el filtro, separadas con una consulta escrita acá aparte. */
  it('solo PRO: fotos, adjuntos y «con encuesta» dan las WO que tienen ese ícono, y nada más', async () => {
    const surveyed = Number(
      (
        await one(
          `SELECT i.id_dealer_provider AS id FROM SURVEY_WO_USER_REL s JOIN INVOICE i ON i.id = s.id_workorder
             JOIN CONTRATISTA c ON c.id = i.id_dealer_provider LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
            WHERE (s.fecha_submited IS NOT NULL OR s.fecha_ignored IS NOT NULL) AND i.estado = 1 AND ${PROVIDER}
            GROUP BY 1 ORDER BY COUNT(*) DESC LIMIT 1`,
          [],
          'una empresa con encuestas',
        )
      ).id,
    )
    const found: Record<string, number> = {}
    for (const idCompany of new Set([mainCompany, surveyed])) {
      const user = await userOf('Admin General', adminGeneral, idCompany)
      // El mes que termina en la última WO con ese dato: así ningún filtro se compara vacío contra vacío por la fecha.
      const last = async (condition: string) => {
        const rows: Array<{ day: unknown }> = await srs.query(
          `SELECT DATE(MAX(i.fecha_alta)) AS day FROM INVOICE i WHERE i.id_dealer_provider = ? AND i.estado = 1 AND ${condition}`,
          [idCompany],
        )
        return rows[0]?.day ? String(rows[0].day).slice(0, 10) : null
      }
      const hasSurvey = 'EXISTS (SELECT 1 FROM SURVEY_WO_USER_REL s WHERE s.id_workorder = i.id AND COALESCE(s.fecha_submited, s.fecha_ignored) IS NOT NULL)'
      const cases: Array<{ name: string; filter: Partial<WorkOrdersFilter>; condition: string; near: string }> = [
        { name: 'con fotos', filter: { photo: true }, condition: 'i.have_image <> 0', near: 'i.have_image > 0' },
        { name: 'sin fotos', filter: { photo: false }, condition: 'i.have_image = 0', near: 'i.have_image > 0' },
        { name: 'con adjuntos', filter: { attachments: true }, condition: 'i.have_wo_image <> 0', near: 'i.have_wo_image > 0' },
        { name: 'sin adjuntos', filter: { attachments: false }, condition: 'i.have_wo_image = 0', near: 'i.have_wo_image > 0' },
        { name: 'con encuesta', filter: { survey: true }, condition: hasSurvey, near: hasSurvey },
      ]
      for (const c of cases) {
        const day = await last(c.near)
        if (!day) continue
        const now: WoNow = { today: day, now: `${day} 12:00:00` }
        const base: WorkOrdersFilter = {
          ...EMPTY_WORK_ORDERS_FILTER,
          dealerIds: await busiestDealers(idCompany, day, 500),
          dateFrom: addDay(day, -29),
          dateTo: day,
        }
        const everything = await nestAll(user, base, now)
        const matching = new Set(
          ids(await srs.query(`SELECT i.id FROM INVOICE i WHERE i.id IN (${everything.ids.map(() => '?').join(',')}) AND ${c.condition}`, everything.ids)),
        )
        const filtered = await nestAll(user, { ...base, ...c.filter }, now)
        const where = `empresa ${idCompany}, ${c.name}`
        expect({ where, ids: filtered.ids }).toEqual({ where, ids: everything.ids.filter((id) => matching.has(id)) })
        expect({ where, count: filtered.summary.count, total: cents(filtered.summary.total) }).toEqual({ where, count: matching.size, total: filtered.rowsTotal })
        found[c.name] = (found[c.name] ?? 0) + matching.size
      }
    }
    console.log(`Filtros solo de PRO: ${JSON.stringify(found)}`)
    for (const name of ['con fotos', 'sin fotos', 'con adjuntos', 'sin adjuntos', 'con encuesta']) expect({ name, some: (found[name] ?? 0) > 0 }).toEqual({ name, some: true })
  })

  describe('la puerta, por HTTP', () => {
    const tokenOf = (idUsuario: number, selection: number | null) =>
      new JwtService({}).sign({ data: { id: idUsuario, codigoInterno: '', idUsuarioRolrel: selection } }, { secret: process.env.JWT_SECRET, algorithm: 'HS256' })
    const post = (path: string, token: string | null, body: unknown) =>
      fetch(`${url}/api/srs/work-orders${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(body),
      })

    it('Admin General con la empresa elegida: /list y /summary dan lo mismo que el núcleo; sin dealer, 400', async () => {
      const today = await todayOf(mainCompany)
      const dealerIds = await busiestDealers(mainCompany, today, 3)
      const token = tokenOf(adminGeneral, mainCompany)
      const body = { dealerIds, dateFrom: addDay(today, -2), dateTo: today, limit: 25, offset: 0, unknownField: 'x' }

      const list = await post('/list', token, body)
      expect(list.status).toBe(200)
      const page = await list.json()
      expect(page.rows.length).toBe(25)
      expect(page.hasMore).toBe(true)

      const user = await userOf('Admin General', adminGeneral, mainCompany)
      const filter: WorkOrdersFilter = { ...EMPTY_WORK_ORDERS_FILTER, dealerIds, dateFrom: body.dateFrom, dateTo: today }
      const direct = await core.list(user.viewer, filter, { offset: 0, limit: 25 })
      expect(page.rows.map((r: any) => r.id)).toEqual(direct.rows.map((r) => r.id))
      // Las fechas viajan como texto, tal como están en la base.
      const stored = await one('SELECT i.fecha_alta AS createdAt FROM INVOICE i WHERE i.id = ?', [page.rows[0].id], 'la WO de la primera fila')
      expect(page.rows[0].createdAt).toBe(String(stored.createdAt))
      expect(page.rows[0].createdAt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/)
      // Todas las filas son de la empresa de la sesión y de los dealers pedidos.
      const owners: Array<{ n: unknown }> = await srs.query(
        `SELECT COUNT(*) AS n FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
          WHERE i.id IN (${page.rows.map(() => '?').join(',')}) AND (i.id_dealer_provider <> ? OR d.id_dealer NOT IN (${dealerIds.map(() => '?').join(',')}))`,
        [...page.rows.map((r: any) => r.id), mainCompany, ...dealerIds],
      )
      expect(Number(owners[0].n)).toBe(0)

      const second = await (await post('/list', token, { ...body, offset: 25 })).json()
      expect(second.rows.some((r: any) => page.rows.some((p: any) => p.id === r.id))).toBe(false)

      const summary = await post('/summary', token, body)
      expect(summary.status).toBe(200)
      expect(await summary.json()).toEqual(await core.summary(user.viewer, filter))

      for (const empty of [{}, { dealerIds: [] }]) {
        const res = await post('/list', token, empty)
        expect(res.status).toBe(400)
        expect((await res.json()).message).toBe(SELECT_DEALER_MESSAGE)
        expect((await post('/summary', token, empty)).status).toBe(400)
      }
      expect((await post('/list', token, { dealerIds, limit: 10 })).status).toBe(400)
      expect((await post('/list', token, { dealerIds, statusIds: [99] })).status).toBe(400)
      expect((await post('/list', token, { dealerIds, dateFrom: today })).status).toBe(400)
    })

    it('otra empresa en el encabezado no cambia nada: manda la del token', async () => {
      const today = await todayOf(mainCompany)
      const dealerIds = await busiestDealers(mainCompany, today, 2)
      const other = Number(
        (
          await one(
            `SELECT c.id FROM CONTRATISTA c LEFT JOIN CONTRATISTA p ON p.id = c.id_empresa
              WHERE ${PROVIDER} AND c.id <> ? AND EXISTS (SELECT 1 FROM INVOICE i WHERE i.id_dealer_provider = c.id) ORDER BY c.id LIMIT 1`,
            [mainCompany],
            'otra empresa proveedora con WO',
          )
        ).id,
      )
      const body = { dealerIds, dateFrom: addDay(today, -1), dateTo: today }
      const plain = await (await post('/summary', tokenOf(adminGeneral, mainCompany), body)).json()
      const res = await fetch(`${url}/api/srs/work-orders/summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tokenOf(adminGeneral, mainCompany)}`, 'x-srs-dealer-provider': String(other) },
        body: JSON.stringify(body),
      })
      expect(res.status).toBe(200)
      expect(await res.json()).toEqual(plain)
      expect(plain.count).toBeGreaterThan(0)
      // Con la otra empresa elegida, los dealers de la primera no devuelven nada suyo.
      const asOther = await (await post('/summary', tokenOf(adminGeneral, other), body)).json()
      const crossed: Array<{ n: unknown }> = await srs.query(
        `SELECT COUNT(*) AS n FROM INVOICE i JOIN DEPARTMENT d ON d.id = i.id_department
          WHERE i.id_dealer_provider = ? AND i.estado = 1 AND d.id_dealer IN (${dealerIds.map(() => '?').join(',')})
            AND i.fecha_alta >= ? AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY)`,
        [other, ...dealerIds, body.dateFrom, body.dateTo],
      )
      expect(asOther.count).toBeLessThanOrEqual(Number(crossed[0].n))
    })

    it('Admin Company y sin empresa elegida: 403; sin token: 401', async () => {
      const today = await todayOf(mainCompany)
      const dealerIds = await busiestDealers(mainCompany, today, 1)
      const adminCompany = Number(
        (
          await one(
            `SELECT u.id_usuario AS id FROM usuarios u JOIN USUARIO_ROL_REL urr ON urr.id_usuario = u.id_usuario AND urr.id_rol = 2
              WHERE u.estado = 1 AND u.is_inactive = 0 AND u.id_contratista_owner = ? ORDER BY u.id_usuario LIMIT 1`,
            [mainCompany],
            'un Admin Company activo',
          )
        ).id,
      )
      for (const path of ['/list', '/summary']) {
        expect((await post(path, tokenOf(adminCompany, null), { dealerIds })).status).toBe(403)
        expect((await post(path, tokenOf(adminGeneral, null), { dealerIds })).status).toBe(403)
        expect((await post(path, null, { dealerIds })).status).toBe(401)
      }
    })
  })
})
