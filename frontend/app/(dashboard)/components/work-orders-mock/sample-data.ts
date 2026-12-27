/**
 * Datos inventados de la maqueta de Work Orders (plans/plan-wo-v0-e0-preparacion, T3): dealers, autos y personas que no
 * existen. No salen de la base ni se guardan.
 */
import type { HeaderSample } from '@/lib/filter-context'

export type WoStatus = 'inTransit' | 'arrived' | 'inProcess' | 'completed' | 'pause'
export const WO_STATUSES: { id: number; key: WoStatus; color: string }[] = [
  { id: 15, key: 'inTransit', color: '#64748b' },
  { id: 5, key: 'arrived', color: '#f59e0b' },
  { id: 6, key: 'inProcess', color: '#0ea5e9' },
  { id: 7, key: 'completed', color: '#16a34a' },
  { id: 16, key: 'pause', color: '#dc2626' },
]

export type MockService = {
  id: number
  name: string
  note?: string
  qty: number
  price: number
  piecework: number
  addedBy?: string
  noteRequired?: boolean
  invoice?: { number: string; type: string; date: string; sent: boolean; checkDate?: string; check?: string }
}

export type MockWo = {
  id: number
  vin: string
  year: string
  make: string
  model: string
  color: string
  paint: string
  stock: string
  wo: string
  status: WoStatus
  date: string
  time: string
  dealerId: string
  department: string
  services: MockService[]
  sp?: string
  sa?: string
  tech?: string
  ro: string
  po: string
  tag: string
  roRequired?: boolean
  poRequired?: boolean
  spot?: boolean
  promise?: string
  age: string
  approved: 'none' | 'yes' | 'no' | 'pending' | 'inspected'
  unapproveNote?: string
  createdBy: string
  external?: boolean
  obs?: string
  photos: number
  attachments: number
  keyHolder?: string
  woMap?: boolean
  carMap?: boolean
  survey?: boolean
  deleted?: boolean
  paid?: boolean
  employees: number[]
}

export const DEALERS = [
  { id: '900001', label: 'Bayfront Motors' },
  { id: '900002', label: 'Palmetto Auto Group' },
  { id: '900003', label: 'Coral Ridge Cars' },
]
export const dealerName = (id: string) => DEALERS.find((d) => d.id === id)?.label ?? ''

export const HEADER_SAMPLE: HeaderSample = {
  dealers: DEALERS,
  districts: [
    { id: 1, label: 'South Florida', dealerIds: [900001, 900003] },
    { id: 2, label: 'Central Florida', dealerIds: [900002] },
  ],
}

export const DEPARTMENTS = [
  { id: 1, label: 'New Car', sublabel: 'Bayfront Motors' },
  { id: 2, label: 'Used Car', sublabel: 'Bayfront Motors' },
  { id: 3, label: 'Service', sublabel: 'Palmetto Auto Group' },
  { id: 4, label: 'Body Shop', sublabel: 'Coral Ridge Cars' },
]

export const SERVICES = [
  { id: 1, label: 'Full Detail', price: 145, piecework: 38 },
  { id: 2, label: 'New Car Delivery', price: 65, piecework: 16 },
  { id: 3, label: 'Express Wash', price: 22, piecework: 5 },
  { id: 4, label: 'Window Tint', price: 210, piecework: 70 },
  { id: 5, label: 'Paint Protection Film', price: 480, piecework: 160 },
  { id: 6, label: 'Interior Shampoo', price: 85, piecework: 24 },
  { id: 7, label: 'Headlight Restoration', price: 60, piecework: 18 },
]

export const EMPLOYEES = [
  { id: 1, nombre: 'Marisol Quintana', role: 'Detailer' },
  { id: 2, nombre: 'Devin Hartwell', role: 'Detailer' },
  { id: 3, nombre: 'Rocío Paredes', role: 'Tint Technician' },
  { id: 4, nombre: 'Tomás Ibarra', role: 'Porter' },
]

const CONTACT_NAMES = ['Karen Holloway', 'Luis Benavente', 'Peter Vance', 'Andrea Molnar']
export const CONTACTS = CONTACT_NAMES.map((label, i) => ({ id: i + 1, label }))

export const SAMPLE_POINT = { lat: 25.7617, lng: -80.1918 }

const s = (id: number, extra: Partial<MockService> = {}): MockService => {
  const base = SERVICES.find((x) => x.id === id)!
  return { id, name: base.label, price: base.price, piecework: base.piecework, qty: 1, ...extra }
}

export const WORK_ORDERS: MockWo[] = [
  {
    id: 1, vin: '4T1G11AK8RU284617', year: '2026', make: 'Toyota', model: 'Camry', color: 'Red', paint: '#b91c1c', stock: 'B20418', wo: 'BFM10482',
    status: 'inProcess', date: '12/27/2026', time: '08:14 AM', dealerId: '900001', department: 'New Car',
    services: [s(2), s(4, { note: '20% rear, 35% front' })], sp: 'Karen Holloway', ro: '', po: '77120', tag: '118', roRequired: true,
    promise: '12/27/2026 04:30 PM', age: '3H 12M', approved: 'yes', createdBy: 'Karen Holloway', external: true, photos: 4, attachments: 2,
    keyHolder: 'Devin Hartwell', woMap: true, carMap: true, employees: [2, 3],
  },
  {
    id: 2, vin: '1HGCY2F57RA091346', year: '2025', make: 'Honda', model: 'Accord', color: 'Silver', paint: '#94a3b8', stock: 'B20397', wo: 'BFM10481',
    status: 'arrived', date: '12/27/2026', time: '07:52 AM', dealerId: '900001', department: 'Used Car',
    services: [s(1), s(6, { addedBy: 'Luis Benavente' })], sa: 'Luis Benavente', tech: 'Peter Vance', ro: '48116', po: '', tag: '', poRequired: true,
    spot: true, age: '1H 40M', approved: 'no', unapproveNote: 'Wrong department', createdBy: 'Marisol Quintana', obs: 'Customer waiting in the lounge.',
    photos: 0, attachments: 1, employees: [],
  },
  {
    id: 3, vin: '5YJ3E1EA9RF652208', year: '2026', make: 'Tesla', model: 'Model 3', color: 'White', paint: '#e2e8f0', stock: 'P7731', wo: 'PAG05517',
    status: 'pause', date: '12/26/2026', time: '02:20 PM', dealerId: '900002', department: 'Service',
    services: [s(5)], sp: 'Andrea Molnar', ro: '90233', po: '1180', tag: '42', age: '6H 5M', approved: 'yes', createdBy: 'Andrea Molnar', external: true,
    obs: 'Film roll arrives tomorrow morning.', photos: 3, attachments: 0, carMap: true, employees: [3],
  },
  {
    id: 4, vin: '1FTFW3L59RKD40275', year: '2025', make: 'Ford', model: 'F-150', color: 'Blue', paint: '#1d4ed8', stock: 'P7702', wo: 'PAG05509',
    status: 'inTransit', date: '12/26/2026', time: '11:05 AM', dealerId: '900002', department: 'Service',
    services: [s(3, { qty: 2 }), s(7)], sa: 'Peter Vance', ro: '90198', po: '1174', tag: '', age: '', approved: 'none', createdBy: 'Tomás Ibarra',
    photos: 0, attachments: 0, employees: [],
  },
  {
    id: 5, vin: '3GNKBKRS6RS117864', year: '2026', make: 'Chevrolet', model: 'Blazer', color: 'Black', paint: '#1e293b', stock: 'C3316', wo: 'CRC02264',
    status: 'completed', date: '12/27/2026', time: '07:10 AM', dealerId: '900003', department: 'Body Shop',
    services: [
      s(1, { invoice: { number: 'CRC-1180', type: 'WO', date: '12/27/2026', sent: true } }),
      s(3),
    ],
    sp: 'Karen Holloway', ro: '31077', po: '5520', tag: '9', age: '2H 48M', approved: 'pending', createdBy: 'Devin Hartwell', photos: 5, attachments: 1,
    survey: true, woMap: true, employees: [1, 2],
  },
  {
    id: 6, vin: 'WBA53FJ07RCP48312', year: '2025', make: 'BMW', model: '330i', color: 'Green', paint: '#166534', stock: 'C3298', wo: 'CRC02259',
    status: 'completed', date: '12/27/2026', time: '06:45 AM', dealerId: '900003', department: 'Body Shop',
    services: [s(6, { invoice: { number: 'CRC-1174', type: 'WO', date: '12/27/2026', sent: true, checkDate: '12/27/2026', check: '20551' } })],
    sp: 'Luis Benavente', ro: '31052', po: '5498', tag: '3', age: '1H 30M', approved: 'inspected', createdBy: 'Marisol Quintana', photos: 2, attachments: 0,
    paid: true, survey: true, employees: [1],
  },
  {
    id: 7, vin: '2T3P1RFV8RC390551', year: '2025', make: 'Toyota', model: 'RAV4', color: 'Gray', paint: '#64748b', stock: 'B20371', wo: 'BFM10466',
    status: 'arrived', date: '12/24/2026', time: '09:30 AM', dealerId: '900001', department: 'Used Car',
    services: [s(3)], ro: '48090', po: '77098', tag: '', age: '1D 2H 5M', approved: 'none', createdBy: 'Tomás Ibarra', photos: 0, attachments: 0,
    deleted: true, employees: [],
  },
]

/** Un auto dibujado, para no usar la foto de un auto real. `view` cambia el fondo y el lado. */
export function carPicture(paint: string, view: number): string {
  const flip = view % 2 === 1 ? 'translate(800 0) scale(-1 1)' : ''
  const zoom = view === 2 ? 'translate(-260 -210) scale(1.6)' : view === 3 ? 'translate(-520 -210) scale(1.6)' : ''
  const sky = ['#dbeafe', '#fef3c7', '#e0f2fe', '#ede9fe', '#dcfce7'][view % 5]
  const wheel = (x: number) =>
    `<circle cx="${x}" cy="372" r="54" fill="#0f172a"/><circle cx="${x}" cy="372" r="30" fill="#cbd5e1"/><circle cx="${x}" cy="372" r="9" fill="#475569"/>`
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 520"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".5" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient></defs><rect width="800" height="520" fill="${sky}"/><rect y="390" width="800" height="130" fill="#94a3b8"/><path d="M0 455h800" stroke="#e2e8f0" stroke-width="6" stroke-dasharray="60 40"/><g transform="${zoom} ${flip}"><ellipse cx="400" cy="425" rx="320" ry="16" fill="#334155" opacity=".45"/><path id="b" d="M88 352c-10-46 6-78 60-88l96-16c44-52 92-84 168-84h48c70 0 118 30 160 84l64 14c42 10 52 40 46 90z" fill="${paint}"/><path d="M88 352c-10-46 6-78 60-88l96-16c44-52 92-84 168-84h48c70 0 118 30 160 84l64 14c42 10 52 40 46 90z" fill="url(#g)"/><path d="M272 246c34-38 74-60 128-62v62z" fill="#1e293b"/><path d="M418 184h42c52 2 90 24 122 62H418z" fill="#1e293b"/><path d="M409 180v168M250 250c-10 40-8 70 4 98M600 250c8 36 6 66-4 98" stroke="#0f172a" stroke-opacity=".45" stroke-width="3" fill="none"/><rect x="430" y="270" width="36" height="8" rx="4" fill="#e2e8f0"/><path d="M96 292l40-12v22l-42 8z" fill="#fef9c3"/><path d="M724 280l-34-8v24l38 6z" fill="#fca5a5"/>${wheel(214)}${wheel(596)}</g></svg>`
  return `data:image/svg+xml,${encodeURIComponent(svg)}`
}

/** Las zonas con daño del dibujo: fila * 8 + columna, en una grilla de 14 × 8 como la de la app. */
export const DAMAGED_CELLS = [10, 11, 41, 86, 94]
