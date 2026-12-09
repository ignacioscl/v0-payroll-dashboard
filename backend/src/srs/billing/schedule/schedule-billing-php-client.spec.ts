import http from 'node:http'
import type { AddressInfo } from 'node:net'

import { postScheduleBillingMail } from './schedule-billing-php-client'

/** plans/plan-schedule-billing-v0, §8.5: el pedido al PHP tiene un plazo total, no solo de inactividad del socket. */
describe('postScheduleBillingMail', () => {
  let server: http.Server
  let baseUrl: string
  const timers: NodeJS.Timeout[] = []

  beforeAll(async () => {
    server = http.createServer((req, res) => {
      if (req.url?.includes('schedule-billing-mail')) {
        res.writeHead(200, { 'Content-Type': 'application/json' })
        // Manda un pedazo cada 20 ms y no termina nunca: el socket nunca queda inactivo.
        const t = setInterval(() => res.write(' '), 20)
        timers.push(t)
        res.on('close', () => clearInterval(t))
      }
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })

  afterAll(async () => {
    timers.forEach(clearInterval)
    server.closeAllConnections?.()
    await new Promise<void>((resolve) => server.close(() => resolve()))
  })

  it('una respuesta que sigue mandando pedazos se corta al plazo total', async () => {
    const started = Date.now()
    await expect(
      postScheduleBillingMail({
        baseUrl,
        token: 't',
        request: { idSchedule: 1, dateFrom: '2026-12-03', dateTo: '2026-12-03', idJobRun: 1 },
        timeoutMs: 150,
      }),
    ).rejects.toThrow('tardó demasiado')
    expect(Date.now() - started).toBeLessThan(600)
  })
})
