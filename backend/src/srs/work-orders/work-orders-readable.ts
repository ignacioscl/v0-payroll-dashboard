import { ForbiddenException } from '@nestjs/common'

import type { SqlRunner } from '../shared/mysql-result'
import { woReadableQuery } from './work-orders-list-sql'
import type { WoViewer } from './work-orders-viewer'

/**
 * El alcance de una WO pedida por su id (plans/plan-wo-v0-e1-lista, §7.1, §15 y §16 G1): detalle, historial y archivos.
 * La regla está en un solo lugar, `woReadableQuery`, armada con los mismos pedazos que el WHERE de la lista: la WO existe,
 * es de la empresa de la sesión, L-048 para todo interno (administradores incluidos) y L-046 / L-047 para los demás.
 *
 * Si no la ve: 403 `Forbidden`, **igual si la WO no existe** (no se dice si existe).
 */
export interface ReadableWo {
  id: number
  /** El dealer del departamento de la WO: decide qué casillas valen para esa WO. */
  idDealer: number
  idCar: number
}

export async function findReadableWo(db: SqlRunner, viewer: WoViewer, idInvoice: number): Promise<ReadableWo | null> {
  if (!Number.isInteger(idInvoice) || idInvoice <= 0) return null
  const query = woReadableQuery(viewer, idInvoice)
  const rows: Array<{ id: unknown; idDealer: unknown; idCar: unknown }> = await db.query(query.sql, query.params)
  if (rows.length === 0) return null
  return { id: Number(rows[0].id), idDealer: Number(rows[0].idDealer), idCar: Number(rows[0].idCar) }
}

export async function assertWoReadable(db: SqlRunner, viewer: WoViewer, idInvoice: number): Promise<ReadableWo> {
  const wo = await findReadableWo(db, viewer, idInvoice)
  if (!wo) throw new ForbiddenException('Forbidden')
  return wo
}
