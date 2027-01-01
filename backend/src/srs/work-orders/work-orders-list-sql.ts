/**
 * La lista de Work Orders de PRO: el SQL (plans/plan-wo-v0-e1-lista, §7.2). SQL crudo sobre la conexión `srs`: es un
 * listado con funciones de la base, la excepción de `typeorm-crud-no-raw-sql.mdc`.
 *
 * PAREJA en PHP (copia literal; un cambio en una va en la otra): `InvoiceDao::getWhere` / `loadCount` / `loadPageIds` /
 * `load` (`public/php/dao/InvoiceDao.php:19-230, 337-380, 445-545`), `public/modulos/invoices/api/api.datatable.php:73-201`
 * e `InvoiceService::load` (`public/php/services/InvoiceService.php:61-78`). El texto de legacy, pedazo por pedazo, está
 * en `plans/plan-wo-v0-e1-lista/hechos/01-consulta-lista.md` §3 y §4; los números «pedazo n» y «DW-n» de abajo son los de
 * ese archivo.
 *
 * **Un solo armado del filtro**, `buildWorkOrdersWhere`: lo usan la lista, el resumen y (etapas 2 y 3) la selección de las
 * acciones masivas y el Excel. **Ningún valor del pedido queda dentro del texto del SQL**: un `?` por valor.
 *
 * Diferencias con legacy, todas a propósito (§7.2 del plan; cualquier otra hace fallar la paridad):
 *  1. Price, RO#, PO#, TAG# y el orden por VIN llegan como valores; el SQL lo arma el servidor.
 *  2. RO# / PO# / TAG#: coincidencia exacta de texto (D-A). Legacy compara sin comillas (como número).
 *  3. El proveedor es siempre la empresa de la sesión (D-C).
 *  4. El alcance por usuario se aplica siempre (D-D).
 *  5. «Hoy» es de Nueva York y llega como parámetro (D-E).
 *  6. Rangos semiabiertos, y la condición del rango va una sola vez (D-F).
 *  7. «Filter Date by Completed»: igual que legacy (`BETWEEN` sobre una columna `date`).
 *  8. Approved / Inspected junto con «services added»: el valor se enlaza y el filtro vale.
 *  9. No se piden las columnas que la tabla no usa (ni la llave: §16 del plan).
 * 10. Sin dealer no hay consulta (lo corta el service con 400).
 * 11. No existe «All»: siempre ids primero, por tandas.
 * Y dos de las revisiones (§15, §16 M1 y M7): `idCar` (clic en el VIN: el auto, sin fechas ni filtros del panel) y los
 * filtros atados a una columna que el usuario no ve en algunos dealers.
 */
import { sqlMarks } from '../shared/mysql-result'
import { WoViewer, woUserScope } from './work-orders-viewer'
import type { WoNow } from './work-orders-time'

export type SqlPart = { sql: string; params: unknown[] }

/** `WORKFLOW.id` (`public/php/pojos/Workflow.php:25-45`). */
export const WO_STATUS_IN_TRANSIT = 15
export const WO_STATUS_ARRIVED = 5
export const WO_STATUS_IN_PROCESS = 6
export const WO_STATUS_COMPLETED = 7
export const WO_STATUS_PAUSE = 16
export const WO_STATUSES: readonly number[] = [WO_STATUS_IN_TRANSIT, WO_STATUS_ARRIVED, WO_STATUS_IN_PROCESS, WO_STATUS_COMPLETED, WO_STATUS_PAUSE]

/** El filtro ya validado y normalizado (lo arma `toWorkOrdersFilter` del DTO). Los textos llegan sin espacios al borde. */
export interface WorkOrdersFilter {
  dealerIds: number[]
  /** `YYYY-MM-DD`; los dos o ninguno. */
  dateFrom: string | null
  dateTo: string | null
  vin: string | null
  stock: string | null
  wo: string | null
  statusIds: number[]
  departmentIds: number[]
  serviceIds: number[]
  servicesOut: boolean
  salespersonId: number | null
  advisorId: number | null
  technicianId: number | null
  price: number | null
  ro: string | null
  po: string | null
  tag: string | null
  approved: boolean | null
  inspected: boolean | null
  ownWo: boolean
  /** `true` con fotos (el ícono de la cámara), `false` sin fotos, `null` todas. No existe en legacy. */
  photo: boolean | null
  /** `true` con adjuntos (el clip), `false` sin adjuntos, `null` todas. `false` es el «WO without photo» de legacy (L-035). */
  attachments: boolean | null
  unapproved: boolean
  deleted: boolean
  dateByCompleted: boolean
  withoutPo: boolean
  withoutRo: boolean
  withoutStock: boolean
  /** Con encuesta contestada o ignorada: las WO que muestran el ícono de encuesta. No existe en legacy. */
  survey: boolean
  surveyResponse: boolean
  surveyIgnored: boolean
  surveyTextResponse: boolean
  /** `true` pagas, `false` impagas, `null` todas. */
  paid: boolean | null
  onlyServicesAdded: boolean
  vinOrder: 'asc' | 'desc' | null
  /** Clic en el VIN de una fila: todas las WO de ese auto (§16 M1). */
  idCar: number | null
}

export const EMPTY_WORK_ORDERS_FILTER: Omit<WorkOrdersFilter, 'dealerIds'> = {
  dateFrom: null,
  dateTo: null,
  vin: null,
  stock: null,
  wo: null,
  statusIds: [],
  departmentIds: [],
  serviceIds: [],
  servicesOut: false,
  salespersonId: null,
  advisorId: null,
  technicianId: null,
  price: null,
  ro: null,
  po: null,
  tag: null,
  approved: null,
  inspected: null,
  ownWo: false,
  photo: null,
  attachments: null,
  unapproved: false,
  deleted: false,
  dateByCompleted: false,
  withoutPo: false,
  withoutRo: false,
  withoutStock: false,
  survey: false,
  surveyResponse: false,
  surveyIgnored: false,
  surveyTextResponse: false,
  paid: null,
  onlyServicesAdded: false,
  vinOrder: null,
  idCar: null,
}

/** Los filtros que viven en una columna que el usuario puede no ver en un dealer (§15 «Filtros atados a su columna»). */
export type WoScopedField = 'stock' | 'status' | 'contacts' | 'price' | 'ro' | 'po' | 'tag'

/**
 * Lo que el usuario ve, para el filtro y el resumen. Lo completa el mapa por dealer (§7.3 del plan, otra tarea); **sin
 * dato, el usuario ve todo** (así entra hoy el Admin General, salvo TAG, que resuelve esa tarea).
 */
export interface WoListScope {
  /**
   * Por campo, los dealers (de los elegidos) donde el usuario ve esa columna. Sin la clave: la ve en todos. Con la
   * lista vacía: no la ve en ninguno y **el filtro por ese campo se ignora** (§15). Con algunos: el filtro deja afuera
   * las WO de los otros dealers (§16 M7); Status solo se ignora o vale entero.
   */
  fieldDealers?: Partial<Record<WoScopedField, readonly number[]>>
  /** ¿Puede usar los filtros de encuesta? («Work Orders > View Survey Response»). Sin dato: sí. */
  surveyFilters?: boolean
  /** Dealers donde ve Price: el total suma solo esas WO. Sin dato: todos. */
  priceDealers?: readonly number[]
  /** ¿Ve el total en algún dealer elegido? Si no, el resumen devuelve `total: null`. Sin dato: sí. */
  seesTotal?: boolean
}

/** Legacy no manda RO# / PO# / TAG# cuando el valor es cero (`dynamic-sql-ignore-cero`, `app.dymaicSql.js:9,21`). */
function isZeroText(value: string): boolean {
  return value.trim() !== '' && Number(value) === 0
}

/**
 * El filtro que de verdad se aplica: con `idCar` no rige nada del panel (§16 M1) y, con el alcance de columnas, se
 * ignoran los filtros de las columnas que el usuario no ve en ningún dealer elegido (§15).
 */
export function effectiveWorkOrdersFilter(filter: WorkOrdersFilter, scope: WoListScope = {}): WorkOrdersFilter {
  if (filter.idCar !== null) {
    // Quedan: los dealers, el auto, activas o eliminadas como diga el pedido (la vista normal: solo activas) y el orden.
    return { ...EMPTY_WORK_ORDERS_FILTER, dealerIds: filter.dealerIds, idCar: filter.idCar, deleted: filter.deleted, vinOrder: filter.vinOrder }
  }
  const hidden = (field: WoScopedField) => scope.fieldDealers?.[field] !== undefined && scope.fieldDealers[field]!.length === 0
  const out: WorkOrdersFilter = { ...filter }
  if (hidden('stock')) out.stock = null
  if (hidden('status')) out.statusIds = []
  if (hidden('contacts')) {
    out.salespersonId = null
    out.advisorId = null
    out.technicianId = null
  }
  if (hidden('price')) out.price = null
  if (hidden('ro')) out.ro = null
  if (hidden('po')) out.po = null
  if (hidden('tag')) out.tag = null
  if (out.ro !== null && isZeroText(out.ro)) out.ro = null
  if (out.po !== null && isZeroText(out.po)) out.po = null
  if (out.tag !== null && isZeroText(out.tag)) out.tag = null
  if (scope.surveyFilters === false) {
    out.survey = false
    out.surveyResponse = false
    out.surveyIgnored = false
    out.surveyTextResponse = false
  }
  return out
}

/**
 * El WHERE de la lista (sin la palabra `WHERE`: empieza con ` AND …`), con sus parámetros en el orden de los `?`.
 * Requiere los alias del FROM de abajo: `i`, `c`, `dpto`, `dealer`, `ia`.
 */
export function buildWorkOrdersWhere(viewer: WoViewer, rawFilter: WorkOrdersFilter, now: WoNow, scope: WoListScope = {}): SqlPart {
  if (rawFilter.dealerIds.length === 0) throw new Error('At least one dealer id is required')
  const f = effectiveWorkOrdersFilter(rawFilter, scope)

  let sql = ''
  const params: unknown[] = []
  const add = (text: string, ...values: unknown[]) => {
    sql += ` ${text}`
    params.push(...values)
  }
  const addPart = (part: SqlPart | null) => {
    if (part) add(part.sql, ...part.params)
  }
  /** Rango semiabierto sobre `fecha_alta` (D-F): desde las 00:00 de `from` hasta antes de las 00:00 del día siguiente a `to`. */
  const createdBetween = '(i.fecha_alta >= ? AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY))'
  /** Un filtro de una columna que el usuario ve solo en algunos dealers deja afuera las WO de los otros (§16 M7). */
  const onlyWhereVisible = (field: WoScopedField) => {
    const visible = scope.fieldDealers?.[field]
    if (visible !== undefined && visible.length > 0) add(`AND dpto.id_dealer IN (${sqlMarks(visible)})`, ...visible)
  }

  const hasRange = f.dateFrom !== null && f.dateTo !== null
  const withoutAny = f.withoutPo || f.withoutRo || f.withoutStock
  // `api.datatable.php:123`: «sin VIN ni WO#» (Stock# no cuenta ahí: L-019).
  const noVinNoWo = f.vin === null && f.wo === null
  // `api.datatable.php:124-130`: ¿quedó cargada la fecha de alta? (pedazos 19-20; la mira también «Completed sin fechas»)
  const createdRangeLoaded = hasRange && noVinNoWo && (!withoutAny || f.dateFrom !== f.dateTo)

  if (!f.onlyServicesAdded) {
    // ── Rama A (`InvoiceDao.php:22-180`) ──
    if (f.wo !== null) add('AND i.full_nro LIKE ?', `%${f.wo}%`) // pedazo 1
    if (f.idCar !== null) add('AND i.id_car = ?', f.idCar) // pedazo 2
    if (f.vin !== null) add('AND c.vin LIKE ?', `%${f.vin}%`) // pedazo 3
    if (f.ownWo) add('AND i.id_author = ?', viewer.idUsuario) // pedazo 4: el propio usuario, no un id del pedido
    if (f.stock !== null) {
      add('AND i.stock_number LIKE ?', `%${f.stock}%`) // pedazo 5
      onlyWhereVisible('stock')
    }
    if (noVinNoWo) {
      if (f.withoutStock) add("AND (i.stock_number IS NULL OR i.stock_number = '')") // pedazo 6
      if (f.withoutPo) add("AND (i.po IS NULL OR i.po = '')") // pedazo 7
      if (f.withoutRo) add("AND (i.ro IS NULL OR i.ro = '')") // pedazo 8
    }
    if (f.unapproved) add('AND i.approved = 0') // pedazo 9
    if (f.serviceIds.length > 0) {
      // pedazos 10 y 11. «Filtering Out» se copia tal cual (M D14): WO con algún servicio fuera de la lista.
      add(
        `AND EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr WHERE isr.id_service_invoice ${f.servicesOut ? 'NOT IN' : 'IN'} (${sqlMarks(
          f.serviceIds,
        )}) AND isr.id_invoice = i.id)`,
        ...f.serviceIds,
      )
    }
    if (f.salespersonId !== null) add('AND i.id_phone = ?', f.salespersonId) // pedazo 13
    if (f.technicianId !== null) add('AND ia.ID_TECHNICIAN = ?', f.technicianId) // pedazo 14
    if (f.advisorId !== null) add('AND ia.ID_ADVISOR = ?', f.advisorId) // pedazo 15
    if (f.salespersonId !== null || f.technicianId !== null || f.advisorId !== null) onlyWhereVisible('contacts')
    if (f.departmentIds.length > 0) add(`AND i.id_department IN (${sqlMarks(f.departmentIds)})`, ...f.departmentIds) // pedazo 16

    if (f.dateByCompleted) {
      // `api.datatable.php:192-198`: sin fecha de alta ni Status; Completed por su fecha de Done. Cada extremo cae en hoy
      // por separado. La columna es `date`: el `BETWEEN` no deja entrar una medianoche de más (diferencia 7).
      add(`AND i.id_workflow = ${WO_STATUS_COMPLETED}`) // pedazo 17
      add('AND i.date_last_chg_workflow BETWEEN ? AND ?', f.dateFrom ?? now.today, f.dateTo ?? now.today) // pedazo 21
    } else {
      if (f.statusIds.length > 0) add(`AND i.id_workflow IN (${sqlMarks(f.statusIds)})`, ...f.statusIds) // pedazo 18
      // Pedazos 19-20 y DW-3 (`api.datatable.php:167-169`): en legacy van las dos; acá una vez (diferencia 6). DW-3 va
      // con rango y sin VIN, Stock# ni WO#, también con «sin PO/RO/Stock» y un solo día.
      const rangeByDefaultBlock = hasRange && f.vin === null && f.stock === null && f.wo === null
      if (createdRangeLoaded || rangeByDefaultBlock) add(`AND ${createdBetween}`, f.dateFrom, f.dateTo)
    }

    if (f.paid === false) add('AND i.wo_imported = 0') // pedazo 23
    // Legacy llama «without photo» a no tener adjuntos (`have_wo_image`); las fotos de la cámara son `have_image`.
    if (f.attachments !== null) add(`AND i.have_wo_image ${f.attachments ? '> 0' : '= 0'}`) // pedazo 24 (el «= 0»)
    if (f.photo !== null) add(`AND i.have_image ${f.photo ? '> 0' : '= 0'}`) // solo PRO
    if (f.paid === false) add('AND IS_WO_BILLED(i.id) = 0') // pedazo 25
    if (f.paid === true) add('AND IS_WO_BILLED(i.id) = 1') // pedazo 26
    if (noVinNoWo) {
      if (f.survey) {
        // Solo PRO. La misma condición que `has_survey` de la fila: lo que se filtra es lo que muestra el ícono.
        add(
          'AND EXISTS (SELECT swur.id FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder = i.id' +
            ' AND (swur.fecha_submited IS NOT NULL OR swur.fecha_ignored IS NOT NULL))',
        )
      }
      if (f.surveyResponse) {
        add('AND EXISTS (SELECT swur.id FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder = i.id AND swur.fecha_submited IS NOT NULL)') // 27
      }
      if (f.surveyTextResponse) {
        add(
          'AND EXISTS (SELECT swur.id FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder = i.id AND swur.fecha_submited IS NOT NULL' +
            ' AND EXISTS (SELECT lsq.id FROM SURVEY_QUESTION lsq WHERE lsq.id_survey = swur.id_survey AND lsq.type = 2))',
        ) // 28
      }
      if (f.surveyIgnored) {
        add('AND EXISTS (SELECT swur.id FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder = i.id AND swur.fecha_ignored IS NOT NULL)') // 29
      }
    }
  } else {
    // ── Rama B (`InvoiceDao.php:181-186`): reemplaza a toda la rama A ──
    add(
      'AND EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr' +
        ' INNER JOIN INVOICE_SERVICE _is ON _is.id = isr.id_service_invoice AND isr.is_readed = 0 AND isr.id_usuario_add_service IS NOT NULL' +
        ' INNER JOIN DEPARTMENT dp ON dp.id = _is.id_department' +
        ' WHERE isr.id_invoice = i.id)',
    )
  }

  // ── Comunes a las dos ramas (`InvoiceDao.php:187-228`) ──
  add('AND i.estado = ?', f.deleted ? 0 : 1) // pedazo 30
  add('AND i.id_dealer_provider = ?', viewer.idCompany) // pedazo 31: siempre la empresa de la sesión (D-C)
  add(`AND dpto.id_dealer IN (${sqlMarks(f.dealerIds)})`, ...f.dealerIds) // pedazo 32
  addPart(woHiddenFromInternalPart(viewer)) // pedazo 33 (L-048)
  if (f.approved !== null) add('AND i.approved = ?', f.approved ? 1 : 0) // pedazo 34 (con «services added» también: diferencia 8)
  if (f.inspected !== null) add('AND i.inspected = ?', f.inspected ? 1 : 0) // pedazo 35

  // DW-1: lo que legacy recibe como texto del navegador (diferencias 1 y 2). Va también con «services added».
  if (f.price !== null) {
    add('AND EQUAL_INVOICE_PRICE(i.id, ?)', f.price) // D-B: suma precios sin cantidad, como legacy
    onlyWhereVisible('price')
  }
  if (f.ro !== null) {
    add('AND i.ro = ?', f.ro)
    onlyWhereVisible('ro')
  }
  if (f.po !== null) {
    add('AND i.po = ?', f.po)
    onlyWhereVisible('po')
  }
  if (f.tag !== null) {
    add('AND i.tag = ?', f.tag)
    onlyWhereVisible('tag')
  }

  if (!f.onlyServicesAdded) {
    // DW-2, la vista por defecto «lo abierto y lo de hoy» (`api.datatable.php:158-166`). Con `idCar` no rige (§16 M1).
    const defaultView =
      f.idCar === null && f.vin === null && f.stock === null && f.wo === null && !f.dateByCompleted && !hasRange && f.statusIds.length === 0 && !withoutAny
    if (defaultView) {
      add(
        `AND (i.id_workflow IN (${WO_STATUS_ARRIVED},${WO_STATUS_IN_PROCESS},${WO_STATUS_IN_TRANSIT},${WO_STATUS_PAUSE})` +
          ` OR (i.id_workflow = ${WO_STATUS_COMPLETED} AND ${createdBetween})` +
          ` OR (i.id_workflow = ${WO_STATUS_COMPLETED} AND i.approved = 0))`,
        now.today,
        now.today,
      )
    }
    // DW-4, Quick WO (L-047; `api.datatable.php:172-178`): en esos dealers, solo las WO con algún servicio que el usuario
    // puede crear.
    addPart(woQuickWoPart(viewer))
  }

  // DW-5, «Completed sin fechas» (L-021; `api.datatable.php:199-201`): con Completed entre los Status y sin fecha de alta
  // cargada, de las Completed solo las creadas hoy. Sigue valiendo con «services added» (va fuera de su `if`).
  if (!f.dateByCompleted && f.statusIds.includes(WO_STATUS_COMPLETED) && !createdRangeLoaded) {
    const others = f.statusIds.filter((id) => id !== WO_STATUS_COMPLETED)
    add(
      `AND ((i.id_workflow = ${WO_STATUS_COMPLETED} AND ${createdBetween})${others.length > 0 ? ` OR i.id_workflow IN (${sqlMarks(others)})` : ''})`,
      now.today,
      now.today,
      ...others,
    )
  }

  // DW-6, alcance por usuario (L-046; `InvoiceService.php:66-77`): siempre (D-D).
  addPart(woUserScopePart(viewer))

  return { sql, params }
}

/**
 * Qué WO ve cada usuario, **pedazo por pedazo y en un solo lugar** (plan §7.1 y §15): los usa el WHERE de la lista y,
 * juntos, el alcance de una WO pedida por su id (`woReadableQuery`). Cada uno devuelve `null` si no le aplica a ese usuario.
 * Requieren los alias `i`, `dpto`, `dealer` e `ia`.
 */

/**
 * L-048 (pedazo 33; `api.datatable.php:181-183`, `InvoiceDao.php:204-205`), para todo interno, administradores incluidos:
 * (a) la WO de un externo, In Transit, sin aprobar y con «no mostrar hasta aprobar»; (b) la WO hija con servicio asociado
 * demorado.
 */
export function woHiddenFromInternalPart(viewer: Pick<WoViewer, 'isUserDealer'>): SqlPart | null {
  if (viewer.isUserDealer) return null
  return {
    sql:
      `AND ((NOT (i.not_show_until_approve = 1 AND i.approved = 0 AND IS_USER_EXTERNAL(i.id_author) = 1 AND i.id_workflow = ${WO_STATUS_IN_TRANSIT})` +
      ' OR i.approved IS NULL)' +
      ' AND ((CASE WHEN (ia.has_delay_associate_service = 1 AND ia.id_work_order_main IS NOT NULL) THEN 1 ELSE 0 END) = 0))',
    params: [],
  }
}

/** L-047, Quick WO (DW-4; `api.datatable.php:172-178`): en esos dealers, solo las WO con algún servicio que el usuario puede crear. */
export function woQuickWoPart(viewer: Pick<WoViewer, 'isUserDealer' | 'quickWoDealerIds' | 'idUsuario'>): SqlPart | null {
  if (viewer.isUserDealer || viewer.quickWoDealerIds.length === 0) return null
  return {
    sql:
      `AND ((dpto.id_dealer NOT IN (${sqlMarks(viewer.quickWoDealerIds)})` +
      ' OR EXISTS (SELECT lis.id FROM INVOICE_SERVICE_REL lis WHERE lis.id_invoice = i.id AND ACCESS_SERVICE_USER(?, lis.id_service_invoice, 1, NULL) = 1)))',
    params: [...viewer.quickWoDealerIds, viewer.idUsuario],
  }
}

/** L-046, alcance por usuario (DW-6; `InvoiceService.php:66-77`): nada para administradores. */
export function woUserScopePart(viewer: Pick<WoViewer, 'idRol' | 'sessionCompanyIsDealerType' | 'ownerCompanyIsDealerType' | 'idUsuario'>): SqlPart | null {
  const userScope = woUserScope(viewer)
  if (userScope === 'services') {
    return {
      sql:
        'AND EXISTS (SELECT lis.id FROM INVOICE_SERVICE_REL lis INNER JOIN USUARIO_SERVICE_REL usr ON usr.id_service = lis.id_service_invoice' +
        ' AND usr.id_usuario = ? WHERE lis.id_invoice = i.id)',
      params: [viewer.idUsuario],
    }
  }
  if (userScope === 'dealers') return { sql: 'AND RESTRICTION_DEALER_V2(?, dealer.id)', params: [viewer.idUsuario] }
  return null
}

/**
 * **El alcance de una WO pedida por su id** (plan §7.1 y §15; detalle, historial, archivos): la WO existe, es de la
 * empresa de la sesión, y el usuario la ve con las mismas reglas que la lista: L-048 para todo interno, y Quick WO
 * (L-047) y el alcance por usuario (L-046), que a los administradores no les agregan nada. No mira el estado: una WO
 * eliminada se lee (la lista la muestra con «Deleted WO»). Devuelve, si la ve, lo mínimo para seguir: el dealer y el auto.
 *
 * No es «pareja» de `WoScopeService::assertWoInScope(…, 'read')` de PHP: la de Nest suma L-046 a L-048 (plan §15).
 */
export function woReadableQuery(viewer: WoViewer, idInvoice: number): SqlPart {
  const parts = [woHiddenFromInternalPart(viewer), woQuickWoPart(viewer), woUserScopePart(viewer)].filter((p): p is SqlPart => p !== null)
  return {
    sql:
      `SELECT i.id AS id, dpto.id_dealer AS idDealer, i.id_car AS idCar ${WORK_ORDERS_COUNT_FROM}` +
      ` WHERE i.id = ? AND i.id_dealer_provider = ? ${parts.map((p) => p.sql).join(' ')} LIMIT 1`,
    params: [idInvoice, viewer.idCompany, ...parts.flatMap((p) => p.params)],
  }
}

/** FROM de la consulta de ids y de la de datos (`InvoiceDao.php:469-485`). */
export const WORK_ORDERS_FROM = `
  FROM INVOICE i
  INNER JOIN CONTRATISTA dealer_prov ON dealer_prov.id = i.id_dealer_provider
  INNER JOIN CONTRATISTA comp_prov ON comp_prov.id = dealer_prov.id_empresa
  INNER JOIN usuarios u ON u.id_usuario = i.id_author
  INNER JOIN DEPARTMENT dpto ON dpto.id = i.id_department
  INNER JOIN CONTRATISTA dealer ON dealer.id = dpto.id_dealer
  INNER JOIN WORKFLOW w ON w.id = i.id_workflow
  INNER JOIN CAR c ON c.id = i.id_car
  INNER JOIN datos_parametricos make ON make.id_dato_parametrico = c.id_make
  INNER JOIN datos_parametricos model ON model.id_dato_parametrico = c.id_model
  LEFT JOIN usuarios approvers ON approvers.id_usuario = i.id_approver
  LEFT JOIN usuarios inspect ON inspect.id_usuario = i.id_inspected
  LEFT JOIN PHONE pho ON pho.id = i.id_phone
  LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id
  LEFT JOIN PHONE tech ON tech.id = ia.ID_TECHNICIAN
  LEFT JOIN PHONE advisor ON advisor.id = ia.ID_ADVISOR
  LEFT JOIN usuarios intinspect ON intinspect.id_usuario = ia.id_int_inspected_author`

/** FROM corto de la cuenta (`InvoiceDao.php:342-353`): sin marca, modelo ni los contactos. */
export const WORK_ORDERS_COUNT_FROM = `
  FROM INVOICE i
  INNER JOIN CONTRATISTA dealer_prov ON dealer_prov.id = i.id_dealer_provider
  INNER JOIN CONTRATISTA comp_prov ON comp_prov.id = dealer_prov.id_empresa
  INNER JOIN usuarios u ON u.id_usuario = i.id_author
  INNER JOIN DEPARTMENT dpto ON dpto.id = i.id_department
  INNER JOIN CONTRATISTA dealer ON dealer.id = dpto.id_dealer
  INNER JOIN WORKFLOW w ON w.id = i.id_workflow
  INNER JOIN CAR c ON c.id = i.id_car
  LEFT JOIN usuarios approvers ON approvers.id_usuario = i.id_approver
  LEFT JOIN INVOICE_AUX ia ON ia.ID = i.id`

/**
 * Los siete niveles de legacy (`api.datatable.php:184-191`) más `i.id`, que resuelve siempre igual un empate
 * (`InvoiceDao.php:446`): no aprobadas primero (`approved` nulo cuenta como aprobada); con algún semi obligatorio vacío
 * primero; `GET_WO_ORDER`; aprobadas sin terminar por fecha de aprobación; Completed por fecha de alta descendente; las
 * demás ascendente; número de WO.
 */
export const WORK_ORDERS_ORDER_LEVELS =
  '(CASE WHEN i.approved = 0 THEN 0 ELSE 1 END)' +
  ', HAS_INVOICE_SEMI_REQ(i.ro, i.po, i.stock_number, i.ro_semi_req, i.po_semi_req, i.stock_semi_req) DESC' +
  ', GET_WO_ORDER(i.id_workflow, i.promise_datetime)' +
  `, (CASE WHEN i.approved = 1 AND (i.id_workflow = ${WO_STATUS_IN_PROCESS} OR i.id_workflow = ${WO_STATUS_IN_TRANSIT} OR i.id_workflow = ${WO_STATUS_ARRIVED}) THEN i.approved_date END)` +
  `, (CASE WHEN i.id_workflow = ${WO_STATUS_COMPLETED} THEN i.fecha_alta END) DESC` +
  `, (CASE WHEN i.id_workflow <> ${WO_STATUS_COMPLETED} THEN i.fecha_alta END)` +
  ', i.wo_nro' +
  ', i.id'

/** El ORDER BY entero: el orden por VIN que eligió el usuario (L-016) va adelante de los niveles fijos. */
export function workOrdersOrderBy(vinOrder: 'asc' | 'desc' | null): string {
  const byVin = vinOrder === 'asc' ? 'c.vin, ' : vinOrder === 'desc' ? 'c.vin DESC, ' : ''
  return `ORDER BY ${byVin}${WORK_ORDERS_ORDER_LEVELS}`
}

/** Consulta 1, el resumen: cantidad y total de **todo** el filtro, con el FROM corto. */
export function workOrdersSummaryQuery(where: SqlPart, scope: WoListScope = {}): SqlPart {
  if (scope.seesTotal === false) {
    return { sql: `SELECT COUNT(*) AS count, NULL AS total ${WORK_ORDERS_COUNT_FROM} WHERE 1 ${where.sql}`, params: where.params }
  }
  const price = scope.priceDealers
  if (price === undefined) {
    return {
      sql: `SELECT COUNT(*) AS count, COALESCE(SUM(GET_TOTAL_BY_INVOICE(i.id, 0)), 0) AS total ${WORK_ORDERS_COUNT_FROM} WHERE 1 ${where.sql}`,
      params: where.params,
    }
  }
  // Suma solo las WO de los dealers donde ve Price, como el pie de legacy (que suma las celdas a la vista).
  const total = price.length > 0 ? `CASE WHEN dpto.id_dealer IN (${sqlMarks(price)}) THEN GET_TOTAL_BY_INVOICE(i.id, 0) ELSE 0 END` : '0'
  return {
    sql: `SELECT COUNT(*) AS count, COALESCE(SUM(${total}), 0) AS total ${WORK_ORDERS_COUNT_FROM} WHERE 1 ${where.sql}`,
    params: [...price, ...where.params],
  }
}

/**
 * Consulta 2, los ids de la tanda (regla `wo-lista-ids-first`): sin las columnas calculadas, con el orden entero. Pide
 * una fila de más para saber si hay otra tanda.
 */
export function workOrdersPageIdsQuery(where: SqlPart, vinOrder: 'asc' | 'desc' | null, offset: number, limit: number): SqlPart {
  return {
    sql: `SELECT i.id ${WORK_ORDERS_FROM} WHERE 1 ${where.sql} ${workOrdersOrderBy(vinOrder)} LIMIT ?, ?`,
    params: [...where.params, offset, limit + 1],
  }
}

/** Las columnas de la fila (`InvoiceDao.php:497-539`, sin las que la tabla no usa: diferencia 9). */
export const WORK_ORDERS_SELECT = `
  i.id, i.id_car, i.estado, i.fecha_alta, i.date_last_chg_workflow, i.time_last_chg_workflow,
  i.full_nro, i.wo_nro, i.stock_number AS inv_stock_number, i.ro, i.po, i.tag,
  i.ro_semi_req, i.po_semi_req, i.stock_semi_req,
  i.id_workflow, w.descripcion AS workflow_name, w.icon AS workflow_icon, w.color AS workflow_color,
  i.promise_datetime, i.observation, i.damage, i.salesman, i.has_spot,
  i.have_image, i.have_wo_image, i.lat, i.lng,
  i.approved, i.approved_date, approvers.nombre AS approver_name, ia.UN_APPROVE_NOTE AS unapprove_note,
  i.inspected, i.inspected_date, inspect.nombre AS inspector_name,
  i.internal_inspected, ia.internal_inspected_date, intinspect.nombre AS internal_inspector_name,
  dealer_prov.has_final_inspect, dealer_prov.has_internal_inspect,
  ia.NOTE AS pause_note,
  u.nombre AS author_name, IS_USER_EXTERNAL(i.id_author) AS is_author_external,
  i.id_department, dpto.nombre AS department_name,
  dealer.id AS dealer_id, GET_DEALER_NAME_BY_PROVIDER(dealer_prov.id, dealer.id) AS dealer_name,
  c.vin, c.year AS car_year, c.color AS car_color, c.stock_number AS car_stock_number, c.lat AS car_lat, c.lng AS car_lng,
  make.nombre AS make_name, model.nombre AS model_name,
  i.id_phone, pho.nombre AS phone_name, pho.email AS phone_email, pho.phone AS phone_number,
  ia.ID_TECHNICIAN AS id_technician, tech.nombre AS tech_name,
  ia.ID_ADVISOR AS id_advisor, advisor.nombre AS advisor_name, advisor.email AS advisor_email, advisor.phone AS advisor_phone,
  GET_TOTAL_BY_INVOICE(i.id, 0) AS total,
  time_format(CARFLOW_GET_WORKED_TIME_BY_WO(i.id), '%H:%i') AS time_worked,
  GET_EMPLOYEES_BY_WO(i.id) AS employees_string,
  GET_SERVICES_NAMES_BY_WO(i.id) AS invoice_services_names,
  CASE WHEN (SELECT COUNT(swur.id) FROM SURVEY_WO_USER_REL swur WHERE swur.id_workorder = i.id
              AND (swur.fecha_submited IS NOT NULL OR swur.fecha_ignored IS NOT NULL)) > 0 THEN 1 ELSE 0 END AS has_survey`

/**
 * Consulta 3, los datos de los ids de la tanda, en ese orden. Los ids salen de la consulta 2 (enteros de la base) y van
 * igual por parámetro; la empresa se repite acá: cada consulta lleva su filtro de empresa (regla `tenant-scope-every-query`).
 */
export function workOrdersRowsQuery(ids: readonly number[], idCompany: number): SqlPart {
  if (ids.length === 0) throw new Error('At least one work order id is required')
  return {
    sql: `SELECT ${WORK_ORDERS_SELECT} ${WORK_ORDERS_FROM}
      WHERE i.id IN (${sqlMarks(ids)}) AND i.id_dealer_provider = ?
      ORDER BY FIELD(i.id, ${sqlMarks(ids)})`,
    params: [...ids, idCompany, ...ids],
  }
}
