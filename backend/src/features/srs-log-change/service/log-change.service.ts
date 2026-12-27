import { Inject, Injectable } from '@nestjs/common'

import { GlobalBaseService } from 'src/commons/service/global.base.service'
import { LogChangeQueryDto } from '../dto/log-change.dto'
import { LogChange, LOG_CHANGE_ORIGEN_PRO } from '../entity/log-change.entity'
import { LogChangeRepository } from '../repository/log-change.repository'

/** `LOG_CHANGE.desc_json` es `text` (64 KB); PROD está en modo estricto y un JSON más largo daría error (D7). */
export const LOG_JSON_MAX_BYTES = 60_000

/** Lo que se loguea de un cheque: los datos antes y después, y los ítems que entran o salen. */
export type BillingLogPayload = {
  action: string
  [key: string]: unknown
  items?: unknown[]
}

const bytes = (value: string) => Buffer.byteLength(value, 'utf8')

/**
 * Parte el JSON del log de un cheque en piezas de hasta `max` bytes (D7): todo lo que no es `items` va en cada parte,
 * con `part` y `parts`, y los ítems se reparten en orden. Si entra en una, una sola, sin `part`.
 */
export function splitBillingLog(payload: BillingLogPayload, max = LOG_JSON_MAX_BYTES): string[] {
  const whole = JSON.stringify(payload)
  if (bytes(whole) <= max || !payload.items?.length) return [whole]
  const { items, ...head } = payload
  // Lugar para `"part":9999,"parts":9999,"items":[]` y las comas.
  const room = max - bytes(JSON.stringify({ ...head, part: 9999, parts: 9999, items: [] }))
  const chunks: unknown[][] = []
  let current: unknown[] = []
  let size = 0
  for (const item of items) {
    const itemBytes = bytes(JSON.stringify(item)) + 1
    if (current.length && size + itemBytes > room) {
      chunks.push(current)
      current = []
      size = 0
    }
    current.push(item)
    size += itemBytes
  }
  if (current.length) chunks.push(current)
  return chunks.map((chunk, i) => JSON.stringify({ ...head, part: i + 1, parts: chunks.length, items: chunk }))
}

/** Histórico de reglas recurrentes (`id_exp_repetitive`), con `origen = 'pro'`. */
@Injectable()
export class LogChangeService extends GlobalBaseService<LogChange, LogChangeQueryDto> {
  constructor(@Inject(LogChangeRepository) private readonly repository: LogChangeRepository) {
    super()
  }

  protected getRepository(): LogChangeRepository {
    return this.repository
  }

  logRule(idExpRepetitive: number, idAutor: number, descCambio: string, descJson: unknown) {
    return this.create({
      idExpRepetitive,
      idAutor,
      descCambio,
      descJson: descJson === undefined ? null : JSON.stringify(descJson),
      origen: LOG_CHANGE_ORIGEN_PRO,
    })
  }

  /**
   * Una línea en el Log de una invoice (WO to be Billed, plans/plan-wo-to-be-billed-v0 T3). `desc_json` va nulo: el Log
   * de la invoice, en Pro y en legacy, lee un objeto como la foto de una generic. La única con detalle es «Invoice
   * reactivated», con su propio formato (`reactivatedLogJson`).
   */
  logInvoiceStatement(idInvoiceStatement: number, idAutor: number, descCambio: string, descJson: string | null = null) {
    return this.create({
      idInvoiceStatement,
      idAutor,
      descCambio,
      descJson,
      origen: LOG_CHANGE_ORIGEN_PRO,
    })
  }

  /** Una línea en el Log de una WO (eliminar, RO# / PO#; WO to be Billed T5 y T6), con los textos de legacy. */
  logWorkOrder(idInvoice: number, idAutor: number, descCambio: string) {
    return this.create({
      idInvoice,
      idAutor,
      descCambio,
      descJson: null,
      origen: LOG_CHANGE_ORIGEN_PRO,
    })
  }

  /**
   * El Log de un cheque (plans/plan-reconciliations-v0, D7): una fila por acción con `id_billing`, el autor y en
   * `desc_json` lo que cambió. Si el JSON pasa de `LOG_JSON_MAX_BYTES`, varias filas («(part i of n)»), en la misma
   * transacción del que llama.
   */
  async logBilling(idBilling: number, idAutor: number, descCambio: string, payload: BillingLogPayload): Promise<number> {
    const parts = splitBillingLog(payload)
    for (let i = 0; i < parts.length; i++) {
      await this.create({
        idBilling,
        idAutor,
        descCambio: parts.length > 1 ? `${descCambio} (part ${i + 1} of ${parts.length})` : descCambio,
        descJson: parts[i],
        origen: LOG_CHANGE_ORIGEN_PRO,
      })
    }
    return parts.length
  }

  listForRule(idExpRepetitive: number, take = 200) {
    return this.repository.listForRule(idExpRepetitive, take)
  }

  /** El último que tocó cada WO y cuándo (LOG_CHANGE + LOG_WO_WORKFLOW_CHANGE). */
  lastWorkOrderChanges(idContratista: number, invoiceIds: readonly number[]) {
    return this.repository.lastWorkOrderChanges(idContratista, invoiceIds)
  }
}
