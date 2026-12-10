import { Injectable } from '@nestjs/common'
import http from 'node:http'
import https from 'node:https'

import type { ScheduleBillingRecipientResult } from '../../../features/schedule-billing-run/entity/schedule-billing-run.jobsentity'

/**
 * Pedido Nest → PHP del mail al cliente de una regla del schedule (plans/plan-schedule-billing-v0, D9, §8.5): un POST a
 * `php/api/schedule-billing-mail.php` con la clave de máquina en `X-Job-Token`. Molde: `vin-recheck-php-client.ts`.
 * El PHP arma los XLSX y manda el mail con el mismo código de legacy, y devuelve el resultado por destinatario.
 */

export const SCHEDULE_BILLING_MAIL_PATH = '/php/api/schedule-billing-mail.php'

/**
 * Tiempo máximo del pedido (regla «todo pedido servidor → servidor con tiempo máximo»): el PHP arma un XLSX por invoice
 * y manda un mail por destinatario; 5 minutos (§8.5). Vencido, el mail queda `unknown` (D6) y no se reenvía solo.
 */
export const SCHEDULE_BILLING_MAIL_TIMEOUT_MS = 5 * 60_000

export type ScheduleBillingMailRequest = {
  idSchedule: number
  dateFrom: string
  dateTo: string
  idJobRun: number
  /** Solo estos destinatarios (reintento o `resend`); sin valor, todos los de la regla. */
  recipients?: string[]
}

export type ScheduleBillingMailData = {
  /** Resultado por dirección. */
  recipients: Record<string, ScheduleBillingRecipientResult>
  /** Invoices que trajo el mail. */
  invoices: number
}

export type ScheduleBillingMailResponse = { status: 'success' | 'fail'; message: string; data: ScheduleBillingMailData | null }

export type PostScheduleBillingMail = (opts: {
  baseUrl: string
  token: string
  request: ScheduleBillingMailRequest
  timeoutMs?: number
}) => Promise<ScheduleBillingMailResponse>

/**
 * Un pedido; el JSON de ErrorManager, o un Error si no hubo respuesta (red, tiempo vencido, respuesta rara). Un Error
 * quiere decir «no se sabe si salió»: el job lo registra como `unknown`.
 */
export const postScheduleBillingMail: PostScheduleBillingMail = (opts) => {
  const url = new URL(SCHEDULE_BILLING_MAIL_PATH, `${opts.baseUrl.replace(/\/$/, '')}/`)
  const lib = url.protocol === 'https:' ? https : http
  const body = Buffer.from(JSON.stringify(opts.request), 'utf8')
  const headers: Record<string, string | number> = {
    'X-Job-Token': opts.token,
    'Content-Type': 'application/json',
    Accept: 'application/json',
    'Content-Length': body.length,
  }
  return new Promise((resolve, reject) => {
    // Plazo TOTAL desde que arranca el pedido: `req.setTimeout` solo mide inactividad del socket, y una respuesta que
    // sigue mandando pedazos lo estiraría sin límite con el candado del job tomado.
    const timeoutMs = opts.timeoutMs ?? SCHEDULE_BILLING_MAIL_TIMEOUT_MS
    let settled = false
    const clock: { timer?: NodeJS.Timeout } = {}
    const done = (fn: () => void) => {
      if (settled) return
      settled = true
      if (clock.timer) clearTimeout(clock.timer)
      fn()
    }
    const req = lib.request(url, { method: 'POST', headers }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c))
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8')
        let parsed: any
        try {
          parsed = JSON.parse(text)
        } catch {
          done(() => reject(new Error(`respuesta inesperada del PHP (HTTP ${res.statusCode})`)))
          return
        }
        done(() =>
          resolve({
            status: parsed?.status === 'success' ? 'success' : 'fail',
            message: String(parsed?.error?.message ?? '') || `HTTP ${res.statusCode}`,
            data: (parsed?.data ?? null) as ScheduleBillingMailData | null,
          }),
        )
      })
      res.on('error', (e) => done(() => reject(e)))
    })
    clock.timer = setTimeout(() => {
      done(() => reject(new Error('el PHP tardó demasiado en responder')))
      req.destroy()
    }, timeoutMs)
    req.on('error', (e) => done(() => reject(new Error(`no se pudo llegar al PHP: ${e.message}`))))
    req.write(body)
    req.end()
  })
}

/** El cliente como provider, para que el job lo reciba inyectado (y la prueba lo cambie por un doble). */
@Injectable()
export class ScheduleBillingPhpClient {
  post: PostScheduleBillingMail = (opts) => postScheduleBillingMail(opts)
}
