import { Inject, Injectable } from '@nestjs/common'

import { GlobalBaseService } from 'src/commons/service/global.base.service'
import { InvoiceStatementScheduleQueryDto } from '../dto/invoice-statement-schedule.dto'
import { InvoiceStatementSchedule } from '../entity/invoice-statement-schedule.entity'
import { InvoiceStatementSchSelSerRelRepository } from '../repository/invoice-statement-sch-sel-ser-rel.repository'
import { InvoiceStatementScheduleRepository } from '../repository/invoice-statement-schedule.repository'

/**
 * Una regla con el instante de su alta (`UNIX_TIMESTAMP(create_date)`, independiente de la zona de la sesión, D19) y el
 * nombre del dealer para la empresa (`GET_DEALER_NAME_BY_PROVIDER`, regla dealer-display-name-by-provider).
 */
export type ScheduleRuleRow = InvoiceStatementSchedule & { createdEpoch: number; dealerName: string }

/**
 * Las reglas de Schedule Billing (plans/plan-schedule-billing-v0, §8.3). En la etapa 1 solo lectura, para el job
 * `schedule-billing`.
 */
@Injectable()
export class InvoiceStatementScheduleService extends GlobalBaseService<
  InvoiceStatementSchedule,
  InvoiceStatementScheduleQueryDto
> {
  constructor(
    @Inject(InvoiceStatementScheduleRepository) private readonly repository: InvoiceStatementScheduleRepository,
    @Inject(InvoiceStatementSchSelSerRelRepository) private readonly selRels: InvoiceStatementSchSelSerRelRepository,
  ) {
    super()
  }

  protected getRepository(): InvoiceStatementScheduleRepository {
    return this.repository
  }

  /**
   * Las reglas con `estado` dado, en el orden del cron de legacy (`excecution_order, id DESC`, D11), sin el tope de 100
   * de `Filter.php:11`. Con `ids`, solo esas.
   */
  async listOrdered(estado: 0 | 1, ids?: number[]): Promise<ScheduleRuleRow[]> {
    const query = this.repository
      .createQueryBuilder('s')
      .addSelect('UNIX_TIMESTAMP(s.create_date)', 'created_epoch')
      .addSelect('GET_DEALER_NAME_BY_PROVIDER(s.id_dealer_provider, s.id_dealer)', 'dealer_name')
      .where('s.estado = :estado', { estado })
    if (ids?.length) query.andWhere('s.id IN (:...ids)', { ids })
    query.orderBy('s.excecution_order', 'ASC').addOrderBy('s.id', 'DESC')
    const { entities, raw } = await query.getRawAndEntities()
    const extraById = new Map<number, { createdEpoch: number; dealerName: string }>(
      raw.map((r: Record<string, unknown>) => [
        Number(r.s_id),
        { createdEpoch: Number(r.created_epoch), dealerName: String(r.dealer_name ?? '').trim() },
      ]),
    )
    return entities.map((e) =>
      Object.assign(e, extraById.get(e.id) ?? { createdEpoch: Number.MAX_SAFE_INTEGER, dealerName: '' }),
    )
  }

  /** Los servicios elegidos de una regla tipo 4, en el orden de la tabla (el `SELECT` de legacy no ordena: `id`). */
  async selectedServices(idSchedule: number): Promise<number[]> {
    const rows = await this.selRels.find({ where: { idStatementSchedule: idSchedule }, order: { id: 'ASC' } })
    return rows.map((r) => r.idInvService)
  }
}
