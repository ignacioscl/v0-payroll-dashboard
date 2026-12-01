import { Inject, Injectable } from '@nestjs/common'
import { In } from 'typeorm'

import { GlobalBaseService } from 'src/commons/service/global.base.service'
import { BillingQueryDto } from '../dto/billing-query.dto'
import { BillingWoRel } from '../entity/billing-wo-rel.entity'
import { BillingWoRelRepository } from '../repository/billing-wo-rel.repository'

/** Filas por sentencia al grabar o borrar lo que paga un cheque. */
export const WO_REL_BATCH = 500

export type NewCheckItem = {
  idStatement: number | null
  idStatementInvRel: number | null
  nroBilled: number
}

/** `BILLING_WO_REL` (plans/plan-reconciliations-v0, T3). Lo llama el orquestador dentro de su transacción. */
@Injectable()
export class BillingWoRelService extends GlobalBaseService<BillingWoRel, BillingQueryDto> {
  constructor(@Inject(BillingWoRelRepository) private readonly repository: BillingWoRelRepository) {
    super()
  }

  protected getRepository(): BillingWoRelRepository {
    return this.repository
  }

  /** Una fila por ítem. La restricción única de la 037 rechaza un repetido (`ER_DUP_ENTRY`). Devuelve los ids. */
  async insertItems(idBilling: number, items: readonly NewCheckItem[]): Promise<number[]> {
    const ids: number[] = []
    for (let i = 0; i < items.length; i += WO_REL_BATCH) {
      const batch = items.slice(i, i + WO_REL_BATCH).map((item) => ({
        idBilling,
        idStatement: item.idStatement,
        idStatementInvRel: item.idStatementInvRel,
        nroBilled: item.nroBilled,
      }))
      const result = await this.repository.insert(batch)
      for (const identifier of result.identifiers) ids.push(Number(identifier?.id))
    }
    return ids
  }

  /** Borra exactamente esas filas del cheque y devuelve cuántas borró (el que llama compara con las pedidas). */
  async deleteRows(idBilling: number, ids: readonly number[]): Promise<number> {
    let affected = 0
    for (let i = 0; i < ids.length; i += WO_REL_BATCH) {
      const result = await this.repository.delete({ idBilling, id: In(ids.slice(i, i + WO_REL_BATCH)) })
      affected += result.affected ?? 0
    }
    return affected
  }
}
