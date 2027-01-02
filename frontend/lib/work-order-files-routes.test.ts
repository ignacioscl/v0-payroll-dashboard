/**
 * Las rutas de Next de fotos y adjuntos de una WO (plans/plan-wo-v0-e1-lista §7.5, C5 y C6), contra un Nest y un Node
 * falsos (servidores locales): sin permiso del Nest no se llama al Node; un nombre que no está en la lista del Node da
 * 404 sin pedir el archivo; un Node que no responde da 504; y el camino feliz.
 */
import http from 'node:http'
import type { AddressInfo, Socket } from 'node:net'
import { NextRequest } from 'next/server'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/upstream-timeouts', () => ({ BACKEND_TIMEOUT_MS: 2_000, NODE_TICKETS_TIMEOUT_MS: 300, NODE_WO_FILES_TIMEOUT_MS: 300 }))
const session = vi.fn()
vi.mock('@/lib/auth/session', () => ({ getSrsSession: () => session() }))

import { GET as attachmentFile } from '@/app/api/work-order-files/[idInvoice]/attachments/[filename]/route'
import * as attachmentsRoute from '@/app/api/work-order-files/[idInvoice]/attachments/route'
import { GET as photoFile } from '@/app/api/work-order-files/[idInvoice]/photos/[filename]/route'
import * as photosRoute from '@/app/api/work-order-files/[idInvoice]/photos/route'
import { UPSTREAM_TIMEOUT_MESSAGE } from '@/lib/upstream-error'

const sockets = new Set<Socket>()
function listen(server: http.Server): Promise<string> {
  server.on('connection', (s) => {
    sockets.add(s)
    s.on('close', () => sockets.delete(s))
  })
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)))
}

/** Lo que cada servidor falso recibió y lo que contesta. */
const nest = { calls: [] as { url: string; headers: http.IncomingHttpHeaders }[], status: 200, body: { idCar: 77, env: 'production' } as unknown }
const node = { calls: [] as string[], auth: [] as (string | undefined)[], list: ['a.jpg', 'scan.pdf', 'b.PNG'] as unknown, listStatus: 200 }
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])

let nestServer: http.Server
let nodeServer: http.Server
let silentServer: http.Server
let nodeUrl = ''
let silentUrl = ''

beforeAll(async () => {
  nestServer = http.createServer((req, res) => {
    nest.calls.push({ url: req.url ?? '', headers: req.headers })
    res.writeHead(nest.status, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(nest.status === 200 ? nest.body : { message: 'Forbidden' }))
  })
  nodeServer = http.createServer((req, res) => {
    const url = req.url ?? ''
    node.calls.push(url)
    node.auth.push(req.headers.authorization)
    if (/^\/\d+\/(invoice|wo)\/\d+(\?env=test)?$/.test(url)) {
      res.writeHead(node.listStatus, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(node.list))
      return
    }
    // El Node sirve el archivo con el tipo que quiera: la ruta de Next no le cree.
    res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Length': String(PNG.length) })
    res.end(PNG)
  })
  // Nunca manda los encabezados.
  silentServer = http.createServer(() => undefined)
  process.env.BACKEND_API_URL = await listen(nestServer)
  nodeUrl = await listen(nodeServer)
  silentUrl = await listen(silentServer)
})

afterAll(async () => {
  sockets.forEach((s) => s.destroy())
  await Promise.all([nestServer, nodeServer, silentServer].map((s) => new Promise((r) => s.close(r))))
})

beforeEach(() => {
  nest.calls = []
  nest.status = 200
  nest.body = { idCar: 77, env: 'production' }
  node.calls = []
  node.auth = []
  node.list = ['a.jpg', 'scan.pdf', 'b.PNG']
  node.listStatus = 200
  process.env.SRS_NODE_API_URL = nodeUrl
  session.mockResolvedValue({ token: 'tok', user: { idDealerProvider: 232, isCompanyTypeCompany: false } })
})

const request = () => new NextRequest('http://local/x')
const list = (kind: 'photos' | 'attachments', idInvoice = '501') =>
  (kind === 'photos' ? photosRoute : attachmentsRoute).GET(request(), { params: Promise.resolve({ idInvoice }) })
const file = (kind: 'photos' | 'attachments', filename: string, idInvoice = '501') =>
  (kind === 'photos' ? photoFile : attachmentFile)(request(), { params: Promise.resolve({ idInvoice, filename }) })

describe('fotos y adjuntos de una WO: solo se lee', () => {
  it('las cuatro rutas exportan solo GET', async () => {
    const withFile = [
      await import('@/app/api/work-order-files/[idInvoice]/photos/[filename]/route'),
      await import('@/app/api/work-order-files/[idInvoice]/attachments/[filename]/route'),
    ]
    for (const mod of [photosRoute, attachmentsRoute, ...withFile]) expect(Object.keys(mod)).toEqual(['GET'])
  })
})

describe('el permiso lo da el Nest, antes de hablar con el Node', () => {
  it('sin sesión: 401, sin llamar al Nest ni al Node', async () => {
    session.mockResolvedValue(null)
    expect((await list('photos')).status).toBe(401)
    expect(nest.calls).toEqual([])
    expect(node.calls).toEqual([])
  })

  it('403 del Nest: la lista y el archivo devuelven 403 y el Node no recibe nada', async () => {
    nest.status = 403
    for (const res of [await list('photos'), await list('attachments'), await file('photos', 'a.jpg'), await file('attachments', 'scan.pdf')]) {
      expect(res.status).toBe(403)
      expect(res.headers.get('cache-control')).toBe('private, no-store')
    }
    expect(nest.calls).toHaveLength(4)
    expect(node.calls).toEqual([])
  })

  it('le pregunta al Nest por esa WO, con el token y la empresa de la sesión', async () => {
    await list('photos', '501')
    expect(nest.calls[0].url).toBe('/api/srs/work-orders/501/files-access')
    expect(nest.calls[0].headers['x-srs-dealer-provider']).toBe('232')
    expect(String(nest.calls[0].headers.authorization ?? '')).toContain('tok')
  })

  it('un id que no es un número: 404 sin llamar a nadie', async () => {
    for (const id of ['abc', '0', '5/../6', '1e3']) expect((await list('photos', id)).status).toBe(404)
    expect(nest.calls).toEqual([])
    expect(node.calls).toEqual([])
  })
})

describe('la lista', () => {
  it('fotos: pide `/<idCar>/invoice/<idWO>` y devuelve los nombres', async () => {
    const res = await list('photos')
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ files: ['a.jpg', 'scan.pdf', 'b.PNG'] })
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(node.calls).toEqual(['/77/invoice/501'])
  })

  it('adjuntos: pide `/<idCar>/wo/<idWO>`; fuera de producción, con `?env=test`', async () => {
    await list('attachments')
    nest.body = { idCar: 77, env: 'test' }
    await list('attachments')
    await list('photos')
    expect(node.calls).toEqual(['/77/wo/501', '/77/wo/501?env=test', '/77/invoice/501?env=test'])
  })

  it('un nombre raro del Node no se lista; sin carpeta en el Node, la lista vacía', async () => {
    node.list = ['ok_1.jpg', '../secret.txt', 'con espacio.png', 7, '.env']
    expect(await (await list('photos')).json()).toEqual({ files: ['ok_1.jpg'] })
    node.listStatus = 404
    expect(await (await list('photos')).json()).toEqual({ files: [] })
  })
})

describe('la credencial', () => {
  it('la lista y el archivo le llegan al Node con la credencial de la sesión, nunca en la dirección', async () => {
    await file('photos', 'a.jpg')
    await list('attachments')
    expect(node.auth).toEqual(['tok', 'tok', 'tok'])
    expect(node.calls.join(' ')).not.toContain('tok')
  })
})

describe('un archivo', () => {
  it('un nombre que no está en la lista del Node: 404 sin pedir el archivo', async () => {
    const res = await file('photos', 'other.jpg')
    expect(res.status).toBe(404)
    expect(node.calls).toEqual(['/77/invoice/501'])
  })

  it('un nombre con otra cosa que letras, números, punto, guion o guion bajo: 404 sin pedir nada al Node', async () => {
    for (const name of ['..%2Fa.jpg', '%2E%2E', 'a%20b.jpg', 'a.jpg%3Fx%3D1', '.env', '%E0%A4%A']) {
      expect((await file('photos', name)).status).toBe(404)
    }
    expect(node.calls).toEqual([])
  })

  it('una foto de la lista: se pide a `/invoices/img/…` y se sirve a la vista, con el tipo que dice su extensión', async () => {
    const res = await file('photos', 'b.PNG')
    expect(res.status).toBe(200)
    expect(node.calls).toEqual(['/77/invoice/501', '/invoices/img/77/501/b.PNG'])
    expect(res.headers.get('content-type')).toBe('image/png')
    expect(res.headers.get('content-disposition')).toBe("inline; filename*=UTF-8''b.PNG")
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('cache-control')).toBe('private, no-store')
    expect(Buffer.from(await res.arrayBuffer())).toEqual(PNG)
  })

  it('un adjunto que no es imagen: se descarga, encerrado; en prueba sale de `wo_test`', async () => {
    nest.body = { idCar: 77, env: 'test' }
    const res = await file('attachments', 'scan.pdf')
    expect(res.status).toBe(200)
    expect(node.calls).toEqual(['/77/wo/501?env=test', '/wo_test/img/77/501/scan.pdf'])
    expect(res.headers.get('content-type')).toBe('application/octet-stream')
    expect(res.headers.get('content-disposition')).toBe("attachment; filename*=UTF-8''scan.pdf")
    expect(res.headers.get('content-security-policy')).toBe('sandbox')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('en prueba las fotos salen de `invoices_test`', async () => {
    nest.body = { idCar: 77, env: 'test' }
    await file('photos', 'a.jpg')
    expect(node.calls[1]).toBe('/invoices_test/img/77/501/a.jpg')
  })
})

describe('tiempo máximo', () => {
  it('el Node no responde: 504 con el texto común, en la lista y en el archivo', async () => {
    process.env.SRS_NODE_API_URL = silentUrl
    for (const res of [await list('photos'), await file('attachments', 'scan.pdf')]) {
      expect(res.status).toBe(504)
      expect(await res.json()).toEqual({ error: UPSTREAM_TIMEOUT_MESSAGE })
    }
  })
})
