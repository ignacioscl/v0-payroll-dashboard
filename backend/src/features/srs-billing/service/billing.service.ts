import { Inject, Injectable } from '@nestjs/common'

import { GlobalBaseService } from 'src/commons/service/global.base.service'
import { BillingQueryDto } from '../dto/billing-query.dto'
import { Billing, BILLING_WORKFLOW_RECONCILED } from '../entity/billing.entity'
import { BillingRepository } from '../repository/billing.repository'

/** Los datos del cheque como se graban (`amount` con dos decimales, como texto para `decimal(10,2)`). */
export type CheckValues = {
  checkNumber: string | null
  amount: number | null
  notes: string | null
  checkDate: string
}

function amountText(amount: number | null): string | null {
  return amount == null ? null : amount.toFixed(2)
}

/**
 * `BILLING` (plans/plan-reconciliations-v0, T3). Lo llama el orquestador dentro de su transacción. Toda escritura va
 * acotada a la empresa y al cheque activo, y cuenta filas: si no tocó la fila, el cheque cambió (409 `CHECK_CHANGED`).
 */
@Injectable()
export class BillingService extends GlobalBaseService<Billing, BillingQueryDto> {
  constructor(@Inject(BillingRepository) private readonly repository: BillingRepository) {
    super()
  }

  protected getRepository(): BillingRepository {
    return this.repository
  }

  /** «Start»: el cheque nuevo, Pending, activo y total (`BillingDao.php:453-454`). Devuelve su id. */
  async insertCheck(data: CheckValues & { idAutor: number; idDealerProvider: number; idDealer: number }): Promise<number> {
    const result = await this.repository.insert({
      idAutor: data.idAutor,
      idDealerProvider: data.idDealerProvider,
      idDealer: data.idDealer,
      checkNumber: data.checkNumber,
      amount: amountText(data.amount),
      observation: data.notes,
      fecha: data.checkDate,
      isPartial: 0,
    })
    const id = Number(result.identifiers[0]?.id)
    if (!Number.isFinite(id) || id < 1) throw new Error('INSERT BILLING did not return an id')
    return id
  }

  /** «Save check»: número, monto, notas y fecha. El workflow no cambia (un Reconciled sigue Reconciled). */
  async updateFields(id: number, idDealerProvider: number, data: CheckValues): Promise<number> {
    const result = await this.repository.update(
      { id, idDealerProvider, estado: 1, isPartial: 0 },
      { checkNumber: data.checkNumber, amount: amountText(data.amount), observation: data.notes, fecha: data.checkDate },
    )
    return result.affected ?? 0
  }

  /** «Complete reconciliation»: `workflow = 1` (`confirmRecon`, `api.billing.php:578-593`). */
  async markReconciled(id: number, idDealerProvider: number): Promise<number> {
    const result = await this.repository.update(
      { id, idDealerProvider, estado: 1, isPartial: 0 },
      { workflow: BILLING_WORKFLOW_RECONCILED },
    )
    return result.affected ?? 0
  }

  /** Delete: `estado = 0`, como legacy (`BillingService.php:59-64`); sus filas las borra el orquestador (P4). */
  async markDeleted(id: number, idDealerProvider: number): Promise<number> {
    const result = await this.repository.update({ id, idDealerProvider, estado: 1, isPartial: 0 }, { estado: 0 })
    return result.affected ?? 0
  }
}
