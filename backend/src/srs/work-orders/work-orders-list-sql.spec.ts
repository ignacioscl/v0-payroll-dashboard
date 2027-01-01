import {
  EMPTY_WORK_ORDERS_FILTER,
  WORK_ORDERS_COUNT_FROM,
  WORK_ORDERS_FROM,
  WORK_ORDERS_ORDER_LEVELS,
  WORK_ORDERS_SELECT,
  WoListScope,
  WorkOrdersFilter,
  buildWorkOrdersWhere,
  effectiveWorkOrdersFilter,
  workOrdersOrderBy,
  workOrdersPageIdsQuery,
  workOrdersRowsQuery,
  workOrdersSummaryQuery,
} from './work-orders-list-sql'
import type { WoViewer } from './work-orders-viewer'

/**
 * El armado del filtro de la lista de Work Orders (plans/plan-wo-v0-e1-lista, C1): una prueba por cada fila de la tabla
 * filtro → condición (`hechos/01-consulta-lista.md` §4, L-015 a L-048 y L-120) y por cada diferencia de §7.2 del plan.
 */

const NOW = { today: '2026-12-04', now: '2026-12-04 10:30:00' }
const COMPANY = 79
const DEALERS = [874, 921]

const adminGeneral: WoViewer = {
  idUsuario: 1,
  idRol: 1,
  idCompany: COMPANY,
  isUserDealer: false,
  sessionCompanyIsDealerType: false,
  ownerCompanyIsDealerType: false,
  quickWoDealerIds: [],
}
const internal: WoViewer = { ...adminGeneral, idUsuario: 4129, idRol: 0 }

const filterOf = (patch: Partial<WorkOrdersFilter> = {}): WorkOrdersFilter => ({ ...EMPTY_WORK_ORDERS_FILTER, dealerIds: DEALERS, ...patch })
const where = (patch: Partial<WorkOrdersFilter> = {}, viewer: WoViewer = adminGeneral, scope?: WoListScope) =>
  buildWorkOrdersWhere(viewer, filterOf(patch), NOW, scope)
const marks = (sql: string) => (sql.match(/\?/g) ?? []).length

const RANGE = { dateFrom: '2026-11-01', dateTo: '2026-11-30' }
const ONE_DAY = { dateFrom: '2026-11-30', dateTo: '2026-11-30' }
const CREATED_BETWEEN = '(i.fecha_alta >= ? AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY))'
const DEFAULT_VIEW = `AND (i.id_workflow IN (5,6,15,16) OR (i.id_workflow = 7 AND ${CREATED_BETWEEN}) OR (i.id_workflow = 7 AND i.approved = 0))`
const COMPLETED_TODAY = `AND ((i.id_workflow = 7 AND ${CREATED_BETWEEN})`
const RANGE_SQL = `AND ${CREATED_BETWEEN}`
const HIDDEN_FROM_INTERNALS = 'AND ((NOT (i.not_show_until_approve = 1 AND i.approved = 0 AND IS_USER_EXTERNAL(i.id_author) = 1 AND i.id_workflow = 15) OR i.approved IS NULL)'
const SERVICES_ADDED = 'INNER JOIN INVOICE_SERVICE _is ON _is.id = isr.id_service_invoice AND isr.is_readed = 0 AND isr.id_usuario_add_service IS NOT NULL'
/** Cuántas veces aparece la condición del rango sobre `fecha_alta`, fuera de la vista por defecto y de «Completed sin fechas». */
const rangeCount = (sql: string) => (sql.match(/(?<!= 7 )AND \(i\.fecha_alta >= \? AND i\.fecha_alta < DATE_ADD\(\?, INTERVAL 1 DAY\)\)/g) ?? []).length

describe('buildWorkOrdersWhere — lo fijo', () => {
  it('siempre: activas, la empresa de la sesión y los dealers elegidos (pedazos 30, 31 y 32; L-045)', () => {
    const w = where()
    expect(w.sql).toContain('AND i.estado = ?')
    expect(w.sql).toContain('AND i.id_dealer_provider = ?')
    expect(w.sql).toContain('AND dpto.id_dealer IN (?,?)')
    expect(w.params).toEqual(expect.arrayContaining([1, COMPANY, ...DEALERS]))
  })

  it('sin dealers no arma nada: es un error de quien llama (diferencia 10)', () => {
    expect(() => buildWorkOrdersWhere(adminGeneral, filterOf({ dealerIds: [] }), NOW)).toThrow('At least one dealer id is required')
  })

  it('un ? por valor: ningún valor del pedido queda dentro del texto del SQL', () => {
    const patch: Partial<WorkOrdersFilter> = {
      dealerIds: [987654321, 987654322],
      dateFrom: '2031-01-02',
      dateTo: '2031-03-04',
      stock: 'STK-XYZ',
      statusIds: [15, 6],
      departmentIds: [777000111],
      serviceIds: [777000222, 777000333],
      salespersonId: 777000444,
      advisorId: 777000555,
      technicianId: 777000666,
      price: 123456.78,
      ro: "RO' OR 1=1 --",
      po: 'PO-QWERTY',
      tag: 'TAG-ASDF',
      approved: true,
      inspected: false,
      ownWo: true,
      deleted: true,
      paid: false,
    }
    const quick: WoViewer = { ...internal, idUsuario: 555000111, idCompany: 555000222, quickWoDealerIds: [555000333] }
    const w = buildWorkOrdersWhere(quick, filterOf(patch), { today: '2032-05-06', now: '2032-05-06 07:08:09' })
    expect(marks(w.sql)).toBe(w.params.length)
    for (const value of ['987654321', '2031-01-02', '2031-03-04', 'STK-XYZ', '777000', '123456', "RO'", 'OR 1=1', 'PO-QWERTY', 'TAG-ASDF', '555000', '2032-05-06']) {
      expect(w.sql).not.toContain(value)
    }
    // Lo mismo con los textos de búsqueda (VIN y WO# apagan otros filtros: van aparte).
    const text = buildWorkOrdersWhere(quick, filterOf({ vin: "VIN'X", wo: 'WO-ZZZ', stock: 'S%' }), NOW)
    expect(marks(text.sql)).toBe(text.params.length)
    for (const value of ["VIN'X", 'WO-ZZZ', 'S%']) expect(text.sql).not.toContain(value)
    expect(text.params).toEqual(expect.arrayContaining(["%VIN'X%", '%WO-ZZZ%', '%S%%']))
  })

  it('con todos los filtros a la vez, los parámetros siguen el orden de los ?', () => {
    const w = where({ ...RANGE, stock: 'A', statusIds: [6], departmentIds: [3], serviceIds: [4], price: 10, ro: 'R1', po: 'P1', tag: 'T1' }, { ...internal, quickWoDealerIds: [874] })
    expect(marks(w.sql)).toBe(w.params.length)
  })
})

describe('buildWorkOrdersWhere — cada filtro (hechos 01 §4)', () => {
  it('L-015 VIN: contiene', () => {
    const w = where({ vin: '1HGCM' })
    expect(w.sql).toContain('AND c.vin LIKE ?')
    expect(w.params).toContain('%1HGCM%')
  })

  it('L-016 orden por VIN: adelante de los siete niveles; sin orden, solo los niveles', () => {
    expect(workOrdersOrderBy('asc')).toBe(`ORDER BY c.vin, ${WORK_ORDERS_ORDER_LEVELS}`)
    expect(workOrdersOrderBy('desc')).toBe(`ORDER BY c.vin DESC, ${WORK_ORDERS_ORDER_LEVELS}`)
    expect(workOrdersOrderBy(null)).toBe(`ORDER BY ${WORK_ORDERS_ORDER_LEVELS}`)
  })

  it('el orden: los siete niveles de legacy y al final i.id', () => {
    expect(WORK_ORDERS_ORDER_LEVELS).toBe(
      '(CASE WHEN i.approved = 0 THEN 0 ELSE 1 END)' +
        ', HAS_INVOICE_SEMI_REQ(i.ro, i.po, i.stock_number, i.ro_semi_req, i.po_semi_req, i.stock_semi_req) DESC' +
        ', GET_WO_ORDER(i.id_workflow, i.promise_datetime)' +
        ', (CASE WHEN i.approved = 1 AND (i.id_workflow = 6 OR i.id_workflow = 15 OR i.id_workflow = 5) THEN i.approved_date END)' +
        ', (CASE WHEN i.id_workflow = 7 THEN i.fecha_alta END) DESC' +
        ', (CASE WHEN i.id_workflow <> 7 THEN i.fecha_alta END)' +
        ', i.wo_nro' +
        ', i.id',
    )
  })

  it('L-017 Stock #: contiene', () => {
    const w = where({ stock: 'P12' })
    expect(w.sql).toContain('AND i.stock_number LIKE ?')
    expect(w.params).toContain('%P12%')
  })

  it('L-018 WO #: contiene', () => {
    const w = where({ wo: 'LPB54' })
    expect(w.sql).toContain('AND i.full_nro LIKE ?')
    expect(w.params).toContain('%LPB54%')
  })

  describe('L-019 VIN y WO # apagan otros filtros; Stock # no', () => {
    const others: Partial<WorkOrdersFilter> = { ...RANGE, withoutPo: true, withoutRo: true, withoutStock: true, survey: true, surveyResponse: true, surveyIgnored: true, surveyTextResponse: true }

    it.each([['vin', { vin: 'ABC' }], ['wo', { wo: 'LPB' }]] as const)('con %s: sin fechas, sin «sin PO/RO/Stock», sin encuestas, sin vista por defecto', (_n, search) => {
      const w = where({ ...others, ...search })
      expect(rangeCount(w.sql)).toBe(0)
      expect(w.sql).not.toContain('i.po IS NULL')
      expect(w.sql).not.toContain('i.ro IS NULL')
      expect(w.sql).not.toContain('i.stock_number IS NULL')
      expect(w.sql).not.toContain('SURVEY_WO_USER_REL')
      expect(w.sql).not.toContain(DEFAULT_VIEW)
      expect(w.params).not.toContain(RANGE.dateFrom)
    })

    it('con Stock # (sin VIN ni WO #): sí van las fechas, «sin PO/RO/Stock» y las encuestas; no la vista por defecto', () => {
      const w = where({ ...others, stock: 'P1' })
      expect(rangeCount(w.sql)).toBe(1)
      expect(w.sql).toContain("AND (i.po IS NULL OR i.po = '')")
      expect(w.sql).toContain("AND (i.ro IS NULL OR i.ro = '')")
      expect(w.sql).toContain("AND (i.stock_number IS NULL OR i.stock_number = '')")
      expect(w.sql).toContain('swur.fecha_submited IS NOT NULL)')
      expect(where({ stock: 'P1' }).sql).not.toContain(DEFAULT_VIEW)
    })

    it('con Stock #, «sin PO» y un solo día: sin fechas (ni los pedazos 19-20 ni DW-3)', () => {
      expect(rangeCount(where({ stock: 'P1', withoutPo: true, ...ONE_DAY }).sql)).toBe(0)
    })
  })

  it('L-020 Status: los elegidos', () => {
    const w = where({ statusIds: [15, 6] })
    expect(w.sql).toContain('AND i.id_workflow IN (?,?)')
    expect(w.params).toEqual(expect.arrayContaining([15, 6]))
    expect(w.sql).not.toContain(DEFAULT_VIEW)
  })

  describe('L-021 «Completed sin fechas» (DW-5)', () => {
    it('con Completed entre los Status y sin rango: de las Completed, solo las creadas hoy; además del pedazo 18', () => {
      const w = where({ statusIds: [6, 7] })
      expect(w.sql).toContain('AND i.id_workflow IN (?,?)')
      expect(w.sql).toContain(`${COMPLETED_TODAY} OR i.id_workflow IN (?))`)
      expect(w.params.filter((p) => p === NOW.today)).toHaveLength(2)
    })

    it('solo Completed: sin el «OR» de los otros estados', () => {
      const w = where({ statusIds: [7] })
      expect(w.sql).toContain(`${COMPLETED_TODAY})`)
    })

    it('con rango cargado no va', () => {
      expect(where({ statusIds: [7], ...RANGE }).sql).not.toContain(COMPLETED_TODAY)
    })

    it('con VIN escrito el rango no se carga: sigue yendo, aunque haya fechas', () => {
      expect(where({ statusIds: [7], vin: 'ABC', ...RANGE }).sql).toContain(COMPLETED_TODAY)
    })

    it('con «sin PO» y un solo día el rango tampoco se carga: va, junto con DW-3', () => {
      const w = where({ statusIds: [7], withoutPo: true, ...ONE_DAY })
      expect(w.sql).toContain(COMPLETED_TODAY)
      expect(rangeCount(w.sql)).toBe(1)
    })

    it('con Filter Date by Completed no va', () => {
      expect(where({ statusIds: [7], dateByCompleted: true }).sql).not.toContain(COMPLETED_TODAY)
    })
  })

  it('L-022 Date: el rango sobre la fecha de alta', () => {
    const w = where(RANGE)
    expect(w.sql).toContain(RANGE_SQL)
    expect(w.params).toEqual(expect.arrayContaining([RANGE.dateFrom, RANGE.dateTo]))
    expect(w.sql).not.toContain(DEFAULT_VIEW)
  })

  it('L-023 Department', () => {
    const w = where({ departmentIds: [11, 12] })
    expect(w.sql).toContain('AND i.id_department IN (?,?)')
    expect(w.params).toEqual(expect.arrayContaining([11, 12]))
  })

  it('L-025 Services: alguna de la lista', () => {
    const w = where({ serviceIds: [5918, 5985] })
    expect(w.sql).toContain('AND EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr WHERE isr.id_service_invoice IN (?,?) AND isr.id_invoice = i.id)')
  })

  it('L-026 «Filtering Out services»: algún servicio fuera de la lista (tal cual legacy); sin servicios no agrega nada', () => {
    expect(where({ serviceIds: [5918], servicesOut: true }).sql).toContain('WHERE isr.id_service_invoice NOT IN (?) AND isr.id_invoice = i.id)')
    expect(where({ servicesOut: true }).sql).toBe(where().sql)
  })

  it('L-028 SP / SA / Tech', () => {
    expect(where({ salespersonId: 9 }).sql).toContain('AND i.id_phone = ?')
    expect(where({ advisorId: 9 }).sql).toContain('AND ia.ID_ADVISOR = ?')
    expect(where({ technicianId: 9 }).sql).toContain('AND ia.ID_TECHNICIAN = ?')
  })

  it('L-029 Price: la función de legacy, que suma precios sin cantidad (D-B)', () => {
    const w = where({ price: 150.5 })
    expect(w.sql).toContain('AND EQUAL_INVOICE_PRICE(i.id, ?)')
    expect(w.params).toContain(150.5)
  })

  it('L-030 RO# / PO# / TAG#: texto exacto, por parámetro; el cero no filtra, como legacy', () => {
    const w = where({ ro: '123A', po: '0045', tag: 'T-9' })
    expect(w.sql).toContain('AND i.ro = ?')
    expect(w.sql).toContain('AND i.po = ?')
    expect(w.sql).toContain('AND i.tag = ?')
    expect(w.params).toEqual(expect.arrayContaining(['123A', '0045', 'T-9']))
    const zero = where({ ro: '0', po: '00', tag: '0.0' })
    expect(zero.sql).toBe(where().sql)
  })

  it('L-031 Approved / Unapproved / Inspected', () => {
    expect(where({ approved: true }).params).toContain(1)
    expect(where({ approved: true }).sql).toContain('AND i.approved = ?')
    const unapproved = where({ approved: false })
    expect(unapproved.sql).toContain('AND i.approved = ?')
    const inspected = where({ inspected: false })
    expect(inspected.sql).toContain('AND i.inspected = ?')
    expect(inspected.params).toContain(0)
    expect(where().sql).not.toContain('i.inspected')
  })

  it('L-034 Own WO: el usuario de la sesión', () => {
    const w = where({ ownWo: true }, internal)
    expect(w.sql).toContain('AND i.id_author = ?')
    expect(w.params).toContain(internal.idUsuario)
  })

  it('L-035 «WO without photo» de legacy es no tener adjuntos: attachments = false', () => {
    expect(where({ attachments: false }).sql).toContain('AND i.have_wo_image = 0')
    expect(where({ attachments: true }).sql).toContain('AND i.have_wo_image > 0')
    expect(where({ attachments: false }).sql).not.toContain('have_image ')
    expect(where().sql).not.toContain('have_wo_image')
  })

  it('Fotos: las de la cámara (have_image), no los adjuntos; se combinan', () => {
    expect(where({ photo: true }).sql).toContain('AND i.have_image > 0')
    expect(where({ photo: false }).sql).toContain('AND i.have_image = 0')
    expect(where({ photo: true }).sql).not.toContain('have_wo_image')
    expect(where().sql).not.toContain('have_image')
    const both = where({ photo: true, attachments: false }).sql
    expect(both).toContain('AND i.have_image > 0')
    expect(both).toContain('AND i.have_wo_image = 0')
  })

  it('L-036 Unapproved WO', () => {
    // La condición de L-048 y la vista por defecto también nombran `i.approved = 0`: se cuenta una más.
    const times = (sql: string) => sql.split('AND i.approved = 0').length - 1
    expect(times(where({ unapproved: true }).sql)).toBe(times(where().sql) + 1)
    expect(where({ unapproved: true }).sql.startsWith(' AND i.approved = 0 ')).toBe(true)
  })

  it('L-037 Deleted WO: las eliminadas en vez de las activas', () => {
    const active = where()
    const deleted = where({ deleted: true })
    expect(deleted.sql).toBe(active.sql)
    expect(active.params[active.params.indexOf(COMPANY) - 1]).toBe(1)
    expect(deleted.params[deleted.params.indexOf(COMPANY) - 1]).toBe(0)
  })

  describe('L-038 Filter Date by Completed', () => {
    it('Completed por su fecha de Done; sin fecha de alta, sin Status, sin vista por defecto', () => {
      const w = where({ dateByCompleted: true, statusIds: [15], ...RANGE })
      expect(w.sql).toContain('AND i.id_workflow = 7')
      expect(w.sql).toContain('AND i.date_last_chg_workflow BETWEEN ? AND ?')
      expect(w.params).toEqual(expect.arrayContaining([RANGE.dateFrom, RANGE.dateTo]))
      expect(w.sql).not.toContain('i.id_workflow IN (?')
      expect(rangeCount(w.sql)).toBe(0)
      expect(w.sql).not.toContain(DEFAULT_VIEW)
      expect(w.params).not.toContain(15)
    })

    it('sin rango: hoy', () => {
      const w = where({ dateByCompleted: true })
      expect(w.params.filter((p) => p === NOW.today)).toHaveLength(2)
    })

    it('VIN, Stock #, WO # y los demás filtros siguen aplicándose', () => {
      const w = where({ dateByCompleted: true, vin: 'ABC', stock: 'P1', departmentIds: [3], ...RANGE })
      expect(w.sql).toContain('AND c.vin LIKE ?')
      expect(w.sql).toContain('AND i.stock_number LIKE ?')
      expect(w.sql).toContain('AND i.id_department IN (?)')
      expect(w.sql).toContain('AND i.date_last_chg_workflow BETWEEN ? AND ?')
    })
  })

  describe('L-039 WO without PO# / RO# / Stock#', () => {
    it('cada casilla, su condición; sin vista por defecto', () => {
      expect(where({ withoutPo: true }).sql).toContain("AND (i.po IS NULL OR i.po = '')")
      expect(where({ withoutRo: true }).sql).toContain("AND (i.ro IS NULL OR i.ro = '')")
      expect(where({ withoutStock: true }).sql).toContain("AND (i.stock_number IS NULL OR i.stock_number = '')")
      expect(where({ withoutPo: true }).sql).not.toContain(DEFAULT_VIEW)
    })

    it('con rango de varios días o de un solo día: el rango va una vez (un solo día: por DW-3)', () => {
      expect(rangeCount(where({ withoutPo: true, ...RANGE }).sql)).toBe(1)
      expect(rangeCount(where({ withoutPo: true, ...ONE_DAY }).sql)).toBe(1)
    })
  })

  it('L-040 Encuestas: contestada, ignorada, con pregunta de texto', () => {
    expect(where({ surveyResponse: true }).sql).toContain('swur.id_workorder = i.id AND swur.fecha_submited IS NOT NULL)')
    expect(where({ surveyIgnored: true }).sql).toContain('swur.id_workorder = i.id AND swur.fecha_ignored IS NOT NULL)')
    expect(where({ surveyTextResponse: true }).sql).toContain('lsq.id_survey = swur.id_survey AND lsq.type = 2))')
  })

  it('Con encuesta: contestada o ignorada, la misma condición que el ícono de la fila', () => {
    const condition = 'swur.id_workorder = i.id AND (swur.fecha_submited IS NOT NULL OR swur.fecha_ignored IS NOT NULL)'
    expect(where({ survey: true }).sql).toContain(condition)
    expect(WORK_ORDERS_SELECT.replace(/\s+/g, ' ')).toContain(condition)
  })

  it('L-041 Paid options: pagas; impagas (y no importadas); sin el filtro, nada', () => {
    expect(where({ paid: true }).sql).toContain('AND IS_WO_BILLED(i.id) = 1')
    const unpaid = where({ paid: false })
    expect(unpaid.sql).toContain('AND IS_WO_BILLED(i.id) = 0')
    expect(unpaid.sql).toContain('AND i.wo_imported = 0')
    expect(where().sql).not.toContain('IS_WO_BILLED')
    expect(where({ paid: true }).sql).not.toContain('wo_imported')
  })

  describe('L-044 vista por defecto: lo abierto y lo de hoy', () => {
    it('sin nada elegido: va, con «hoy» por parámetro', () => {
      const w = where()
      expect(w.sql).toContain(DEFAULT_VIEW)
      expect(w.params.filter((p) => p === NOW.today)).toHaveLength(2)
    })

    it.each([
      ['un rango', RANGE],
      ['un Status', { statusIds: [5] }],
      ['VIN', { vin: 'A' }],
      ['Stock #', { stock: 'A' }],
      ['WO #', { wo: 'A' }],
      ['«sin PO»', { withoutPo: true }],
      ['«sin RO»', { withoutRo: true }],
      ['«sin Stock»', { withoutStock: true }],
      ['Filter Date by Completed', { dateByCompleted: true }],
      ['services added', { onlyServicesAdded: true }],
    ] as Array<[string, Partial<WorkOrdersFilter>]>)('con %s no va', (_n, patch) => {
      expect(where(patch).sql).not.toContain(DEFAULT_VIEW)
    })

    it.each([
      ['Department', { departmentIds: [1] }],
      ['Services', { serviceIds: [1] }],
      ['Price', { price: 10 }],
      ['RO#', { ro: 'A1' }],
      ['Approved', { approved: true }],
      ['Deleted WO', { deleted: true }],
      ['Paid', { paid: true }],
      ['Own WO', { ownWo: true }],
      ['una encuesta', { surveyResponse: true }],
      ['el orden por VIN', { vinOrder: 'asc' }],
    ] as Array<[string, Partial<WorkOrdersFilter>]>)('con %s sigue yendo', (_n, patch) => {
      expect(where(patch).sql).toContain(DEFAULT_VIEW)
    })
  })

  describe('L-046 alcance por usuario', () => {
    it('Admin General y Admin Company: sin restricción', () => {
      for (const idRol of [1, 2]) {
        const w = where({}, { ...internal, idRol })
        expect(w.sql).not.toContain('RESTRICTION_DEALER_V2')
        expect(w.sql).not.toContain('USUARIO_SERVICE_REL')
      }
    })

    it('interno de una empresa detailer: RESTRICTION_DEALER_V2 con su usuario', () => {
      const w = where({}, internal)
      expect(w.sql).toContain('AND RESTRICTION_DEALER_V2(?, dealer.id)')
      expect(w.params[w.params.length - 1]).toBe(internal.idUsuario)
    })

    it('sesión en una empresa de tipo dealer: solo WO con algún servicio asignado al usuario', () => {
      const w = where({}, { ...internal, sessionCompanyIsDealerType: true })
      expect(w.sql).toContain('INNER JOIN USUARIO_SERVICE_REL usr ON usr.id_service = lis.id_service_invoice AND usr.id_usuario = ? WHERE lis.id_invoice = i.id)')
      expect(w.sql).not.toContain('RESTRICTION_DEALER_V2')
    })

    it('tercer caso de legacy: sesión en un detailer y dueña de tipo dealer, sin restricción', () => {
      const w = where({}, { ...internal, ownerCompanyIsDealerType: true })
      expect(w.sql).not.toContain('RESTRICTION_DEALER_V2')
      expect(w.sql).not.toContain('USUARIO_SERVICE_REL')
    })

    it('vale también con «services added» y con idCar', () => {
      expect(where({ onlyServicesAdded: true }, internal).sql).toContain('RESTRICTION_DEALER_V2')
      expect(where({ idCar: 5 }, internal).sql).toContain('RESTRICTION_DEALER_V2')
    })
  })

  describe('L-047 Quick WO', () => {
    const quick: WoViewer = { ...internal, quickWoDealerIds: [874, 880] }

    it('en esos dealers, solo las WO con un servicio que el usuario puede crear', () => {
      const w = where({}, quick)
      expect(w.sql).toContain(
        'AND ((dpto.id_dealer NOT IN (?,?) OR EXISTS (SELECT lis.id FROM INVOICE_SERVICE_REL lis WHERE lis.id_invoice = i.id AND ACCESS_SERVICE_USER(?, lis.id_service_invoice, 1, NULL) = 1)))',
      )
      expect(w.params).toEqual(expect.arrayContaining([874, 880, quick.idUsuario]))
    })

    it('vale para administradores con Quick WO en una fila (legacy no mira el rol)', () => {
      expect(where({}, { ...quick, idRol: 2 }).sql).toContain('ACCESS_SERVICE_USER')
    })

    it('no va con «services added», ni para un usuario dealer, ni sin dealers con Quick WO', () => {
      expect(where({ onlyServicesAdded: true }, quick).sql).not.toContain('ACCESS_SERVICE_USER')
      expect(where({}, { ...quick, isUserDealer: true }).sql).not.toContain('ACCESS_SERVICE_USER')
      expect(where({}, internal).sql).not.toContain('ACCESS_SERVICE_USER')
    })
  })

  describe('L-048 WO que el interno no ve todavía', () => {
    it('para todo interno, administradores incluidos', () => {
      for (const viewer of [adminGeneral, { ...internal, idRol: 2 }, internal]) {
        const w = where({}, viewer)
        expect(w.sql).toContain(HIDDEN_FROM_INTERNALS)
        expect(w.sql).toContain('AND ((CASE WHEN (ia.has_delay_associate_service = 1 AND ia.id_work_order_main IS NOT NULL) THEN 1 ELSE 0 END) = 0))')
      }
    })

    it('vale con «services added» y con idCar; no para un usuario dealer', () => {
      expect(where({ onlyServicesAdded: true }).sql).toContain(HIDDEN_FROM_INTERNALS)
      expect(where({ idCar: 9 }).sql).toContain(HIDDEN_FROM_INTERNALS)
      expect(where({}, { ...internal, isUserDealer: true }).sql).not.toContain('not_show_until_approve')
    })
  })

  describe('L-120 «services added»: reemplaza a toda la rama A', () => {
    const ramaA: Partial<WorkOrdersFilter> = {
      ...RANGE,
      stock: 'P1',
      statusIds: [15],
      departmentIds: [3],
      serviceIds: [4],
      salespersonId: 5,
      advisorId: 6,
      technicianId: 7,
      ownWo: true,
      photo: true,
      attachments: false,
      unapproved: true,
      withoutPo: true,
      surveyResponse: true,
      paid: false,
    }

    it('quedan solo: servicios agregados sin leer, estado, empresa, dealers y L-048', () => {
      const w = where({ onlyServicesAdded: true, ...ramaA })
      expect(w.sql).toContain(SERVICES_ADDED)
      expect(w.sql).toContain('AND i.estado = ?')
      expect(w.sql).toContain('AND i.id_dealer_provider = ?')
      expect(w.sql).toContain('AND dpto.id_dealer IN (?,?)')
      expect(w.sql).toContain(HIDDEN_FROM_INTERNALS)
      for (const gone of ['i.stock_number LIKE', 'i.id_workflow IN', 'i.id_department IN', 'isr.id_service_invoice IN', 'i.id_phone', 'ID_ADVISOR', 'ID_TECHNICIAN', 'i.id_author = ?', 'have_wo_image', 'have_image', 'i.po IS NULL', 'SURVEY_WO_USER_REL', 'IS_WO_BILLED', 'wo_imported', 'i.fecha_alta']) {
        expect(w.sql).not.toContain(gone)
      }
      expect(w.params).toEqual([1, COMPANY, ...DEALERS])
      expect(w.sql).toBe(where({ onlyServicesAdded: true }).sql)
    })

    it('VIN y Filter Date by Completed tampoco rigen', () => {
      const w = where({ onlyServicesAdded: true, vin: 'ABC', wo: 'LPB', dateByCompleted: true })
      expect(w.params).toEqual([1, COMPANY, ...DEALERS])
    })

    it('siguen valiendo Price, RO#, PO#, TAG# y Deleted', () => {
      const w = where({ onlyServicesAdded: true, price: 10, ro: 'R', po: 'P', tag: 'T', deleted: true })
      expect(w.sql).toContain('EQUAL_INVOICE_PRICE(i.id, ?)')
      expect(w.sql).toContain('AND i.ro = ?')
      expect(w.sql).toContain('AND i.po = ?')
      expect(w.sql).toContain('AND i.tag = ?')
      expect(w.params[0]).toBe(0)
    })

    it('«Completed sin fechas» sigue valiendo (api.datatable.php:192-201), aunque el Status de la rama A no', () => {
      const w = where({ onlyServicesAdded: true, statusIds: [7, 15] })
      expect(w.sql).toContain(`${COMPLETED_TODAY} OR i.id_workflow IN (?))`)
      expect(w.sql).not.toContain('AND i.id_workflow IN (?,?)')
      expect(where({ onlyServicesAdded: true, statusIds: [15] }).sql).toBe(where({ onlyServicesAdded: true }).sql)
      expect(where({ onlyServicesAdded: true, statusIds: [7], dateByCompleted: true }).sql).not.toContain(COMPLETED_TODAY)
    })
  })
})

describe('buildWorkOrdersWhere — las diferencias a propósito con legacy (§7.2 del plan)', () => {
  it('1: Price, RO#, PO#, TAG# y el orden por VIN son valores; el SQL lo arma el servidor', () => {
    const w = where({ price: 99, ro: "x' OR '1'='1", po: '1; DROP TABLE INVOICE', tag: '2 OR 1=1' })
    expect(w.sql).not.toContain('DROP')
    expect(w.sql).not.toContain("'1'='1")
    expect(w.sql).not.toContain('OR 1=1')
    expect(w.params).toEqual(expect.arrayContaining([99, "x' OR '1'='1", '1; DROP TABLE INVOICE', '2 OR 1=1']))
    expect(workOrdersOrderBy('c.vin; DROP TABLE x' as never)).toBe(`ORDER BY ${WORK_ORDERS_ORDER_LEVELS}`)
  })

  it('2: RO# / PO# / TAG# se comparan como texto (D-A)', () => {
    const w = where({ ro: '123' })
    expect(w.sql).toContain('AND i.ro = ?')
    expect(w.params).toContain('123')
    expect(w.params).not.toContain(123)
  })

  it('3: el proveedor es la empresa del que mira, nunca un dato del filtro (D-C)', () => {
    const w = where({}, { ...adminGeneral, idCompany: 232 })
    expect(w.sql.match(/i\.id_dealer_provider = \?/g)).toHaveLength(1)
    expect(w.params).toContain(232)
    expect(Object.keys(EMPTY_WORK_ORDERS_FILTER).some((k) => /provider|company/i.test(k))).toBe(false)
  })

  it('4: el alcance por usuario va siempre; el filtro no tiene cómo saltearlo (D-D)', () => {
    expect(Object.keys(EMPTY_WORK_ORDERS_FILTER)).not.toContain('idDepartment')
    for (const patch of [{}, RANGE, { departmentIds: [3] }, { vin: 'A' }, { onlyServicesAdded: true }, { idCar: 4 }, { dateByCompleted: true }]) {
      expect(where(patch, internal).sql).toContain('RESTRICTION_DEALER_V2(?, dealer.id)')
    }
  })

  it('5: «hoy» llega por parámetro; el SQL no usa el reloj de la base (D-E)', () => {
    for (const patch of [{}, { statusIds: [7] }, { dateByCompleted: true }, RANGE]) {
      const w = where(patch)
      expect(w.sql).not.toMatch(/NOW\(|CURDATE\(|CURRENT_DATE|CURRENT_TIMESTAMP|SYSDATE/i)
    }
    const other = buildWorkOrdersWhere(adminGeneral, filterOf(), { today: '2027-01-15', now: '2027-01-15 00:00:01' })
    expect(other.sql).toBe(where().sql)
    expect(other.params.filter((p) => p === '2027-01-15')).toHaveLength(2)
  })

  it('6: rangos semiabiertos y la condición una sola vez (D-F)', () => {
    for (const patch of [{}, RANGE, { statusIds: [7] }, { withoutPo: true, ...RANGE }]) {
      const w = where(patch)
      expect(w.sql).not.toMatch(/fecha_alta\s*<=/)
      expect(w.sql).not.toMatch(/fecha_alta BETWEEN/i)
    }
    const w = where(RANGE)
    expect(rangeCount(w.sql)).toBe(1)
    expect(w.params.filter((p) => p === RANGE.dateFrom)).toHaveLength(1)
    expect(w.params.filter((p) => p === RANGE.dateTo)).toHaveLength(1)
  })

  it('7: Filter Date by Completed usa BETWEEN sobre la fecha de Done (columna date), como legacy', () => {
    expect(where({ dateByCompleted: true, ...RANGE }).sql).toContain('AND i.date_last_chg_workflow BETWEEN ? AND ?')
  })

  it('8: Approved / Inspected con «services added»: el valor se enlaza', () => {
    const w = where({ onlyServicesAdded: true, approved: false, inspected: true })
    expect(w.sql).toContain('AND i.approved = ?')
    expect(w.sql).toContain('AND i.inspected = ?')
    expect(marks(w.sql)).toBe(w.params.length)
    expect(w.params).toEqual([1, COMPANY, ...DEALERS, 0, 1])
  })

  it('9: no se piden las columnas que la tabla no usa, ni la llave', () => {
    for (const unused of ['statusVendorCar', 'employees_ids', 'last_update', 'ia.sort', 'logo_img', 'GET_HAVE_KEY_USER', 'status_key', 'USER_ALLOW_APPROVE', 'WO_HAVE_INVOICE', 'IS_WO_BILLED', 'GET_ID_INVOICE_FROM_WO', 'GET_NRO_INVOICE_FROM_WO']) {
      expect(WORK_ORDERS_SELECT).not.toContain(unused)
    }
    // Y el nombre del dealer es el que le puso el proveedor (regla dealer-display-name-by-provider).
    expect(WORK_ORDERS_SELECT).toContain('GET_DEALER_NAME_BY_PROVIDER(dealer_prov.id, dealer.id) AS dealer_name')
  })

  it('11: no existe «All»: siempre ids primero, con una fila de más para saber si hay otra tanda', () => {
    const w = where(RANGE)
    const ids = workOrdersPageIdsQuery(w, 'desc', 50, 25)
    expect(ids.sql.startsWith('SELECT i.id ')).toBe(true)
    expect(ids.sql).toContain(workOrdersOrderBy('desc'))
    expect(ids.sql.trimEnd().endsWith('LIMIT ?, ?')).toBe(true)
    expect(ids.params).toEqual([...w.params, 50, 26])
    // Sin las columnas calculadas: la base las calcularía para todo el filtro antes de cortar.
    expect(ids.sql.split('ORDER BY')[0]).not.toMatch(/GET_TOTAL_BY_INVOICE|GET_SERVICES_NAMES_BY_WO|CARFLOW_GET_WORKED_TIME_BY_WO/)
  })
})

describe('idCar: clic en el VIN de una fila (§16 M1)', () => {
  const panel: Partial<WorkOrdersFilter> = {
    ...RANGE,
    vin: 'ABC',
    stock: 'P1',
    wo: 'LPB',
    statusIds: [7],
    departmentIds: [3],
    serviceIds: [4],
    servicesOut: true,
    salespersonId: 5,
    price: 10,
    ro: 'R',
    approved: true,
    inspected: true,
    ownWo: true,
    photo: true,
    attachments: false,
    unapproved: true,
    dateByCompleted: true,
    withoutPo: true,
    surveyResponse: true,
    paid: true,
    onlyServicesAdded: true,
  }

  it('filtra por el auto y no rige ningún otro filtro del panel, ni las fechas, ni la vista por defecto', () => {
    const w = where({ idCar: 4242, ...panel })
    expect(w.sql).toContain('AND i.id_car = ?')
    expect(w.params).toEqual([4242, 1, COMPANY, ...DEALERS])
    expect(w.sql).toBe(where({ idCar: 4242 }).sql)
    expect(w.sql).not.toContain(DEFAULT_VIEW)
    expect(w.sql).not.toContain('c.vin LIKE')
  })

  it('quedan la empresa, los dealers, el alcance del usuario y activas (eliminadas solo si el pedido lo dice)', () => {
    const quick: WoViewer = { ...internal, quickWoDealerIds: [874] }
    const w = where({ idCar: 4242 }, quick)
    expect(w.sql).toContain(HIDDEN_FROM_INTERNALS)
    expect(w.sql).toContain('ACCESS_SERVICE_USER')
    expect(w.sql).toContain('RESTRICTION_DEALER_V2')
    expect(where({ idCar: 4242, deleted: true }).params).toEqual([4242, 0, COMPANY, ...DEALERS])
  })

  it('el orden por VIN se conserva', () => {
    expect(effectiveWorkOrdersFilter(filterOf({ idCar: 1, vinOrder: 'desc', ...panel })).vinOrder).toBe('desc')
  })
})

describe('filtros atados a una columna que el usuario no ve (§15 y §16 M7)', () => {
  it('sin dato de columnas, el filtro vale entero (hoy: el Admin General)', () => {
    expect(where({ price: 10 }).sql).not.toMatch(/dpto\.id_dealer IN \(\?\) /)
    expect(where({ price: 10 }).params).toEqual(where({ price: 10 }, adminGeneral, {}).params)
  })

  it.each([
    ['price', { price: 10 }, 'EQUAL_INVOICE_PRICE'],
    ['ro', { ro: 'R1' }, 'i.ro = ?'],
    ['po', { po: 'P1' }, 'i.po = ?'],
    ['tag', { tag: 'T1' }, 'i.tag = ?'],
    ['stock', { stock: 'S1' }, 'i.stock_number LIKE ?'],
    ['contacts', { salespersonId: 5 }, 'i.id_phone = ?'],
    ['contacts', { advisorId: 5 }, 'ia.ID_ADVISOR = ?'],
    ['contacts', { technicianId: 5 }, 'ia.ID_TECHNICIAN = ?'],
  ] as Array<[keyof NonNullable<WoListScope['fieldDealers']>, Partial<WorkOrdersFilter>, string]>)(
    '%s: si no la ve en ningún dealer el filtro se ignora; si la ve en algunos, deja afuera las WO de los otros',
    (field, patch, condition) => {
      const none = where(patch, adminGeneral, { fieldDealers: { [field]: [] } })
      expect(none.sql).not.toContain(condition)
      expect(none.sql).toBe(where().sql)

      const some = where(patch, adminGeneral, { fieldDealers: { [field]: [874] } })
      expect(some.sql).toContain(condition)
      expect(some.sql).toContain('AND dpto.id_dealer IN (?) ')
      expect(marks(some.sql)).toBe(some.params.length)
      // Sin ese filtro, la visibilidad de la columna no recorta la lista.
      expect(where({}, adminGeneral, { fieldDealers: { [field]: [874] } }).sql).toBe(where().sql)
    },
  )

  it('Status: se ignora si no ve la columna en ningún dealer (vuelve la vista por defecto); si la ve en alguno, vale entero', () => {
    const none = where({ statusIds: [15] }, adminGeneral, { fieldDealers: { status: [] } })
    expect(none.sql).toBe(where().sql)
    const some = where({ statusIds: [15] }, adminGeneral, { fieldDealers: { status: [874] } })
    expect(some.sql).toBe(where({ statusIds: [15] }).sql)
  })

  it('encuestas: sin «Work Orders > View Survey Response» los cuatro filtros se ignoran', () => {
    const w = where({ survey: true, surveyResponse: true, surveyIgnored: true, surveyTextResponse: true }, adminGeneral, { surveyFilters: false })
    expect(w.sql).toBe(where().sql)
    expect(where({ surveyResponse: true }, adminGeneral, { surveyFilters: true }).sql).toContain('SURVEY_WO_USER_REL')
  })
})

describe('las tres consultas (regla wo-lista-ids-first)', () => {
  const w = where(RANGE)

  it('resumen: cantidad y total de todo el filtro, con el FROM corto', () => {
    const q = workOrdersSummaryQuery(w)
    expect(q.sql).toContain('SELECT COUNT(*) AS count, COALESCE(SUM(GET_TOTAL_BY_INVOICE(i.id, 0)), 0) AS total')
    expect(q.sql).toContain(WORK_ORDERS_COUNT_FROM)
    expect(q.sql).not.toContain('datos_parametricos')
    expect(q.params).toEqual(w.params)
  })

  it('resumen: sin ver el total no se calcula; viendo Price en algunos dealers, suma solo esas WO', () => {
    const hidden = workOrdersSummaryQuery(w, { seesTotal: false })
    expect(hidden.sql).toContain('NULL AS total')
    expect(hidden.sql).not.toContain('GET_TOTAL_BY_INVOICE')

    const some = workOrdersSummaryQuery(w, { priceDealers: [874] })
    expect(some.sql).toContain('SUM(CASE WHEN dpto.id_dealer IN (?) THEN GET_TOTAL_BY_INVOICE(i.id, 0) ELSE 0 END)')
    expect(some.params).toEqual([874, ...w.params])
    expect(marks(some.sql)).toBe(some.params.length)

    const none = workOrdersSummaryQuery(w, { priceDealers: [] })
    expect(none.sql).not.toContain('GET_TOTAL_BY_INVOICE')
    expect(none.params).toEqual(w.params)
  })

  it('el FROM corto es el largo sin marca, modelo ni contactos', () => {
    for (const join of ['INNER JOIN CONTRATISTA dealer_prov', 'INNER JOIN CONTRATISTA comp_prov', 'INNER JOIN usuarios u', 'INNER JOIN DEPARTMENT dpto', 'INNER JOIN CONTRATISTA dealer ', 'INNER JOIN WORKFLOW w', 'INNER JOIN CAR c', 'LEFT JOIN usuarios approvers', 'LEFT JOIN INVOICE_AUX ia']) {
      expect(WORK_ORDERS_FROM).toContain(join)
      expect(WORK_ORDERS_COUNT_FROM).toContain(join)
    }
    for (const join of ['datos_parametricos make', 'datos_parametricos model', 'LEFT JOIN usuarios inspect', 'LEFT JOIN PHONE pho', 'LEFT JOIN PHONE tech', 'LEFT JOIN PHONE advisor', 'LEFT JOIN usuarios intinspect']) {
      expect(WORK_ORDERS_FROM).toContain(join)
      expect(WORK_ORDERS_COUNT_FROM).not.toContain(join)
    }
  })

  it('datos: los ids de la tanda, en ese orden, y otra vez la empresa', () => {
    const q = workOrdersRowsQuery([30, 10, 20], COMPANY)
    expect(q.sql).toContain('WHERE i.id IN (?,?,?) AND i.id_dealer_provider = ?')
    expect(q.sql).toContain('ORDER BY FIELD(i.id, ?,?,?)')
    expect(q.params).toEqual([30, 10, 20, COMPANY, 30, 10, 20])
    expect(() => workOrdersRowsQuery([], COMPANY)).toThrow()
  })
})
