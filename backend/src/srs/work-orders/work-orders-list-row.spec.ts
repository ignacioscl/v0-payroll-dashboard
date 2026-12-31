import {
  approvedDisplay,
  hasSemiReqEmpty,
  parseServiceNames,
  phoneMask,
  toWorkOrderRow,
  workedMinutesOf,
  workedTimeLabel,
} from './work-orders-list-row'
import { WO_VIEW_NONE, applyViewByDealer } from './work-orders-view-by-dealer'

/** La fila de la lista de Work Orders: lo que el servidor calcula (plans/plan-wo-v0-e1-lista, §7.2 y §8). */

const NOW = { today: '2026-12-04', now: '2026-12-04 10:00:00' }

/** Una fila como la devuelve la consulta de datos, con la conexión en `dateStrings`. */
const raw = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 4457980,
  id_car: 991,
  estado: 1,
  fecha_alta: '2026-12-04 09:15:00',
  date_last_chg_workflow: '2026-12-04',
  time_last_chg_workflow: '09:40:10',
  full_nro: 'LPB54538',
  wo_nro: 54538,
  inv_stock_number: 'P1234',
  ro: null,
  po: '77',
  tag: null,
  ro_semi_req: 1,
  po_semi_req: 0,
  stock_semi_req: 0,
  id_workflow: 6,
  workflow_name: 'In Process',
  workflow_icon: '<i class="fal fa-cog"></i>',
  workflow_color: '#0a0',
  promise_datetime: '2026-12-04 10:45:00',
  observation: '',
  damage: null,
  salesman: 'John',
  has_spot: 0,
  have_image: 3,
  have_wo_image: 0,
  lat: '25.76170000000000',
  lng: '-80.19180000000000',
  approved: null,
  approved_date: null,
  approver_name: null,
  unapprove_note: null,
  inspected: null,
  inspected_date: null,
  inspector_name: null,
  internal_inspected: null,
  internal_inspected_date: null,
  internal_inspector_name: null,
  has_final_inspect: 0,
  has_internal_inspect: 0,
  pause_note: null,
  author_name: 'Administrator',
  is_author_external: 0,
  id_department: 12,
  department_name: 'Detail',
  dealer_id: 874,
  dealer_name: 'Mike Rezi Nissan',
  vin: '1HGCM82633A004352',
  car_year: 2020,
  car_color: 'Black',
  car_stock_number: 'P1234',
  car_lat: null,
  car_lng: null,
  make_name: 'Honda',
  model_name: 'Accord',
  id_phone: 55,
  phone_name: 'Ann',
  phone_email: 'ann@example.com',
  phone_number: '3055551234',
  id_technician: null,
  tech_name: null,
  id_advisor: 60,
  advisor_name: 'Bob',
  advisor_email: '',
  advisor_phone: '',
  total: '150.50',
  time_worked: '26:05',
  employees_string: 'Carl, Dan',
  invoice_services_names: 'PDI||5918||||1.00,Service package > Wash (2.00)|inside. too|142082|Administrator|2026-11-16 19:30:04|0|2.00',
  has_survey: 1,
  ...over,
})

describe('toWorkOrderRow', () => {
  const row = toWorkOrderRow(raw(), { now: NOW, companyHighlights: true })

  it('las fechas viajan como texto, tal como salen de la base: nunca un Date', () => {
    expect(row.createdAt).toBe('2026-12-04 09:15:00')
    expect(row.statusDate).toBe('2026-12-04')
    expect(row.statusTime).toBe('09:40:10')
    expect(row.promiseAt).toBe('2026-12-04 10:45:00')
    expect(row.services[1].addedAt).toBe('2026-11-16 19:30:04')
    const dates = Object.values(row).filter((v) => v instanceof Date)
    expect(dates).toEqual([])
    expect(JSON.stringify(row)).not.toMatch(/T\d{2}:\d{2}:\d{2}(\.\d+)?Z/)
  })

  it('identificación: la WO por su número, activa, su auto, su dealer con el nombre que le puso el proveedor', () => {
    expect(row).toMatchObject({
      id: 4457980,
      deleted: false,
      fullNro: 'LPB54538',
      woNro: 54538,
      idCar: 991,
      vin: '1HGCM82633A004352',
      carYear: 2020,
      carMake: 'Honda',
      carModel: 'Accord',
      carColor: 'Black',
      idDealer: 874,
      dealerName: 'Mike Rezi Nissan',
      idDepartment: 12,
      departmentName: 'Detail',
      statusId: 6,
      statusName: 'In Process',
      total: 150.5,
      photosCount: 3,
      attachmentsCount: 0,
      hasSurvey: true,
      lat: 25.7617,
      lng: -80.1918,
    })
    expect(toWorkOrderRow(raw({ estado: 0 }), { now: NOW, companyHighlights: false }).deleted).toBe(true)
  })

  it('contactos: teléfono con máscara; sin id, null', () => {
    expect(row.salesperson).toEqual({ id: 55, name: 'Ann', email: 'ann@example.com', phone: '(305) 555-1234' })
    expect(row.advisor).toEqual({ id: 60, name: 'Bob', email: '', phone: '' })
    expect(row.technician).toBeNull()
    expect(row.salesman).toBe('John')
  })

  it('semi obligatorios: RO lo es y está vacío', () => {
    expect(row.roSemiReq).toBe(true)
    expect(row.poSemiReq).toBe(false)
    expect(row.hasSemiReq).toBe(true)
  })

  it('tiempo trabajado y promesa, ya calculados', () => {
    expect(row.workedMinutes).toBe(26 * 60 + 5)
    expect(row.workedTime).toBe('1D 2H 5M')
    // Faltan 45 minutos: reloj rojo, fila amarilla, y la promesa es de hoy.
    expect(row.promiseLevel).toBe('red')
    expect(row.rowHighlight).toBe('yellow')
    expect(row.promiseIsToday).toBe(true)
  })

  it('la fila se pinta solo si la empresa de la sesión está en la lista y la WO no está Completed', () => {
    expect(toWorkOrderRow(raw(), { now: NOW, companyHighlights: false }).rowHighlight).toBeNull()
    expect(toWorkOrderRow(raw({ id_workflow: 7 }), { now: NOW, companyHighlights: true }).rowHighlight).toBeNull()
    const none = toWorkOrderRow(raw({ promise_datetime: null }), { now: NOW, companyHighlights: true })
    expect(none).toMatchObject({ promiseAt: null, promiseLevel: null, rowHighlight: null, promiseIsToday: false })
  })

  it('vacíos: texto vacío de la base → null donde la pantalla pregunta «¿hay?»', () => {
    expect(row.observation).toBeNull()
    expect(row.damage).toBeNull()
    expect(row.statusNote).toBeNull()
    expect(row.ro).toBeNull()
    expect(row.po).toBe('77')
  })
})

describe('phoneMask (Phone::getPhoneMask)', () => {
  it('(xxx) xxx-xxxx cortando el texto guardado; vacío queda vacío', () => {
    expect(phoneMask('3055551234')).toBe('(305) 555-1234')
    expect(phoneMask('30555512349999')).toBe('(305) 555-1234')
    expect(phoneMask('30555')).toBe('(305) 55-')
    expect(phoneMask('')).toBe('')
    expect(phoneMask(null)).toBe('')
  })
})

describe('tiempo trabajado (Invoice::getParseTime + parseDiffDate2Screen)', () => {
  it('minutos de un HH:MM, con horas de más de un día; sin «:», cero', () => {
    expect(workedMinutesOf('26:05')).toBe(1565)
    expect(workedMinutesOf('00:45')).toBe(45)
    expect(workedMinutesOf('838:59')).toBe(838 * 60 + 59)
    expect(workedMinutesOf(null)).toBe(0)
    expect(workedMinutesOf('')).toBe(0)
  })

  it('el texto de legacy', () => {
    expect(workedTimeLabel(1565)).toBe('1D 2H 5M')
    expect(workedTimeLabel(1440)).toBe('1D')
    expect(workedTimeLabel(125)).toBe('2H 5M')
    expect(workedTimeLabel(120)).toBe('2H')
    expect(workedTimeLabel(1445)).toBe('1D 5M')
    expect(workedTimeLabel(45)).toBe('45 Minutes')
    expect(workedTimeLabel(1)).toBe('1 Minute')
    expect(workedTimeLabel(0)).toBe('')
  })
})

describe('hasSemiReqEmpty (Invoice::hasSemiReq)', () => {
  const none = { ro: 'R', po: 'P', stock: 'S', roSemiReq: 0, poSemiReq: 0, stockSemiReq: 0 }
  it('algún campo semi obligatorio vacío o nulo', () => {
    expect(hasSemiReqEmpty(none)).toBe(false)
    expect(hasSemiReqEmpty({ ...none, ro: '', roSemiReq: 1 })).toBe(true)
    expect(hasSemiReqEmpty({ ...none, po: null, poSemiReq: 1 })).toBe(true)
    expect(hasSemiReqEmpty({ ...none, stock: '', stockSemiReq: 1 })).toBe(true)
    expect(hasSemiReqEmpty({ ...none, ro: '', po: '', stock: '' })).toBe(false)
    expect(hasSemiReqEmpty({ ...none, roSemiReq: 1, poSemiReq: 1, stockSemiReq: 1 })).toBe(false)
  })
})

describe('parseServiceNames (GET_SERVICES_NAMES_BY_WO)', () => {
  it('un servicio de la WO y uno agregado después, sin leer', () => {
    expect(parseServiceNames('PDI||5918||||1.00,Service package > Wash (2.00)|inside. too|142082|Administrator|2026-11-16 19:30:04|0|2.00')).toEqual([
      { name: 'PDI', comment: '', idService: 5918, addedBy: '', addedAt: null, read: null, qty: 1 },
      { name: 'Service package > Wash (2.00)', comment: 'inside. too', idService: 142082, addedBy: 'Administrator', addedAt: '2026-11-16 19:30:04', read: false, qty: 2 },
    ])
  })

  it('agregado y ya leído; sin servicios', () => {
    expect(parseServiceNames('Service 2||147996|Administrator|2026-07-28 17:05:06|1|1.00')[0].read).toBe(true)
    expect(parseServiceNames(null)).toEqual([])
    expect(parseServiceNames('')).toEqual([])
  })
})

describe('approvedDisplay: la columna Approved (plan §16 M2 y §17 M1)', () => {
  const base = { approved: null as boolean | null, inspected: null as number | null, internalInspected: null as number | null, statusId: 7, companyHasInspection: true }

  it('sin auto: nulo vacío, 0 la X, 1 la tilde', () => {
    expect(approvedDisplay({ ...base })).toBe('none')
    expect(approvedDisplay({ ...base, approved: false })).toBe('unapproved')
    expect(approvedDisplay({ ...base, approved: true })).toBe('approved')
  })

  it('la X manda: una WO desaprobada nunca muestra el auto', () => {
    expect(approvedDisplay({ ...base, approved: false, inspected: 1, internalInspected: 1 })).toBe('unapproved')
  })

  it('el auto pide: empresa con inspección, WO Completed y alguna inspección que aplique', () => {
    expect(approvedDisplay({ ...base, approved: true, inspected: -1, companyHasInspection: false })).toBe('approved')
    expect(approvedDisplay({ ...base, approved: true, inspected: -1, statusId: 6 })).toBe('approved')
    expect(approvedDisplay({ ...base, approved: true })).toBe('approved')
    expect(approvedDisplay({ ...base, approved: true, inspected: -1 })).toBe('inspectionPending')
  })

  it('va el auto aunque la WO no requiera aprobación (approved nulo)', () => {
    expect(approvedDisplay({ ...base, inspected: -1 })).toBe('inspectionPending')
    expect(approvedDisplay({ ...base, inspected: 1 })).toBe('inspectionApproved')
  })

  it('solo la final: pendiente gris, rechazada rojo, aprobada verde', () => {
    expect(approvedDisplay({ ...base, approved: true, inspected: -1 })).toBe('inspectionPending')
    expect(approvedDisplay({ ...base, approved: true, inspected: 0 })).toBe('inspectionRejected')
    expect(approvedDisplay({ ...base, approved: true, inspected: 1 })).toBe('inspectionApproved')
  })

  it('solo la interna: pendiente gris, rechazada rojo, aprobada verde (§17 M1)', () => {
    expect(approvedDisplay({ ...base, approved: true, internalInspected: -1 })).toBe('inspectionPending')
    expect(approvedDisplay({ ...base, approved: true, internalInspected: 0 })).toBe('inspectionRejected')
    expect(approvedDisplay({ ...base, approved: true, internalInspected: 1 })).toBe('inspectionApproved')
  })

  it('las dos: la interna manda mientras esté pendiente o rechazada; aprobada, decide la final', () => {
    expect(approvedDisplay({ ...base, approved: true, inspected: 1, internalInspected: -1 })).toBe('inspectionPending')
    expect(approvedDisplay({ ...base, approved: true, inspected: 1, internalInspected: 0 })).toBe('inspectionRejected')
    expect(approvedDisplay({ ...base, approved: true, inspected: -1, internalInspected: 1 })).toBe('inspectionPending')
    expect(approvedDisplay({ ...base, approved: true, inspected: 0, internalInspected: 1 })).toBe('inspectionRejected')
    expect(approvedDisplay({ ...base, approved: true, inspected: 1, internalInspected: 1 })).toBe('inspectionApproved')
  })

  it('llega resuelta en la fila', () => {
    const row = toWorkOrderRow(raw({ id_workflow: 7, approved: 1, inspected: -1, internal_inspected: 1, has_final_inspect: 1 }), { now: NOW, companyHighlights: false })
    expect(row).toMatchObject({ approved: true, inspected: -1, internalInspected: 1, approvedDisplay: 'inspectionPending' })
  })
})

describe('applyViewByDealer: el enganche del mapa por dealer', () => {
  const rows = [toWorkOrderRow(raw(), { now: NOW, companyHighlights: false })]

  it('sin vista (`null`), las filas viajan enteras', () => {
    expect(applyViewByDealer(rows, null)).toBe(rows)
  })

  // El recorte celda por celda está en `work-orders-view-by-dealer.spec.ts`.
  it('con mapa y un dealer que no está, la fila viaja sin nada de lo que el mapa decide', () => {
    const [row] = applyViewByDealer(rows, { hasMap: true, fallback: WO_VIEW_NONE, byDealer: {} })
    expect(row).toMatchObject({ total: null, ro: null, po: null, tag: null, stockNumber: null, salesperson: null, workedTime: '', promiseLevel: null })
    expect(row.id).toBe(rows[0].id)
  })
})
