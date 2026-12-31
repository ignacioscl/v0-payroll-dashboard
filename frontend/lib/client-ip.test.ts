/**
 * La IP de origen para el registro de acceso a Work Orders (plans/plan-wo-v0-e1-lista §17 G1 y §18): sale solo del
 * encabezado que garantiza el borde, y el proxy al Nest nunca reenvía el `x-srs-client-ip` del navegador.
 */
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const backend = vi.fn()
vi.mock('@/lib/backend-upstream', () => ({ fetchBackend: (...a: unknown[]) => backend(...a) }))
vi.mock('@/lib/auth/session', () => ({
  getSrsSession: async () => ({ token: 'tok', user: { idDealerProvider: 232, isCompanyTypeCompany: false } }),
}))

import { GET, POST } from '@/app/api/srs-kpis/[...path]/route'
import { clientIpFromRequest } from '@/lib/client-ip'

const env = (name: string | undefined) => ({ TRUSTED_CLIENT_IP_HEADER: name }) as unknown as NodeJS.ProcessEnv
const h = (values: Record<string, string>) => new Headers(values)

describe('clientIpFromRequest', () => {
  it('sin la variable (o vacía) no devuelve nada, aunque vengan encabezados con IP', () => {
    const headers = h({ 'x-forwarded-for': '203.0.113.9', 'x-real-ip': '203.0.113.9' })
    expect(clientIpFromRequest(headers, env(undefined))).toBeNull()
    expect(clientIpFromRequest(headers, env(''))).toBeNull()
    expect(clientIpFromRequest(headers, env('   '))).toBeNull()
  })

  it('lee solo el encabezado nombrado, sin mirar x-forwarded-for', () => {
    const headers = h({ 'x-forwarded-for': '198.51.100.1', 'x-real-ip': '203.0.113.9' })
    expect(clientIpFromRequest(headers, env('x-real-ip'))).toBe('203.0.113.9')
    expect(clientIpFromRequest(headers, env('X-Real-IP'))).toBe('203.0.113.9')
    expect(clientIpFromRequest(headers, env('cf-connecting-ip'))).toBeNull()
  })

  it('acepta IPv4 e IPv6', () => {
    expect(clientIpFromRequest(h({ 'x-real-ip': ' 10.1.2.3 ' }), env('x-real-ip'))).toBe('10.1.2.3')
    expect(clientIpFromRequest(h({ 'x-real-ip': '2001:db8::8a2e:370:7334' }), env('x-real-ip'))).toBe('2001:db8::8a2e:370:7334')
    expect(clientIpFromRequest(h({ 'x-real-ip': '::1' }), env('x-real-ip'))).toBe('::1')
  })

  it('rechaza lo que no es una sola dirección válida', () => {
    for (const value of ['203.0.113.9, 10.0.0.1', '999.1.1.1', '1.2.3', 'localhost', '203.0.113.9:443', '<script>', '1.2.3.4 OR 1=1']) {
      expect(clientIpFromRequest(h({ 'x-real-ip': value }), env('x-real-ip'))).toBeNull()
    }
  })

  it('el nombre de la variable no puede ser el encabezado interno ni un texto que no es un nombre', () => {
    expect(clientIpFromRequest(h({ 'x-srs-client-ip': '203.0.113.9' }), env('x-srs-client-ip'))).toBeNull()
    expect(clientIpFromRequest(h({ 'x-real-ip': '203.0.113.9' }), env('x real ip'))).toBeNull()
  })
})

describe('proxy al Nest: x-srs-client-ip', () => {
  const sent = () => (backend.mock.calls[0][2] as { headers: Record<string, string> }).headers
  const post = (path: string[], headers: Record<string, string>) =>
    POST(new NextRequest(`http://local/api/srs-kpis/${path.join('/')}`, { method: 'POST', headers }), { params: Promise.resolve({ path }) })

  beforeEach(() => {
    backend.mockReset()
    backend.mockResolvedValue(new Response(null, { status: 204 }))
  })
  afterEach(() => {
    delete process.env.TRUSTED_CLIENT_IP_HEADER
  })

  it('en el registro de acceso manda la IP del encabezado de confianza, no la que escribió el navegador', async () => {
    process.env.TRUSTED_CLIENT_IP_HEADER = 'x-real-ip'
    await post(['work-orders', 'access-log'], { 'x-real-ip': '203.0.113.9', 'x-srs-client-ip': '6.6.6.6', 'x-forwarded-for': '6.6.6.6' })
    expect(backend.mock.calls[0][0]).toBe('api/srs/work-orders/access-log')
    expect(sent()['x-srs-client-ip']).toBe('203.0.113.9')
  })

  it('sin la variable no manda nada, aunque el navegador mande el encabezado interno', async () => {
    await post(['work-orders', 'access-log'], { 'x-srs-client-ip': '6.6.6.6', 'x-forwarded-for': '6.6.6.6' })
    expect(sent()).not.toHaveProperty('x-srs-client-ip')
  })

  it('con un valor que no es una IP no manda nada', async () => {
    process.env.TRUSTED_CLIENT_IP_HEADER = 'x-real-ip'
    await post(['work-orders', 'access-log'], { 'x-real-ip': '203.0.113.9, 6.6.6.6', 'x-srs-client-ip': '6.6.6.6' })
    expect(sent()).not.toHaveProperty('x-srs-client-ip')
  })

  it('en cualquier otro pedido el encabezado interno no viaja nunca', async () => {
    process.env.TRUSTED_CLIENT_IP_HEADER = 'x-real-ip'
    const headers = { 'x-real-ip': '203.0.113.9', 'x-srs-client-ip': '6.6.6.6' }
    await post(['work-orders', 'list'], headers)
    expect(sent()).not.toHaveProperty('x-srs-client-ip')
    backend.mockClear()
    await GET(new NextRequest('http://local/api/srs-kpis/work-orders/access-log', { headers }), {
      params: Promise.resolve({ path: ['work-orders', 'access-log'] }),
    })
    expect(sent()).not.toHaveProperty('x-srs-client-ip')
  })
})
