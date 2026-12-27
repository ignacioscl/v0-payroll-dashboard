import { Inject, Injectable } from '@nestjs/common'

import { GlobalBaseService } from 'src/commons/service/global.base.service'
import { InvoiceStatementQueryDto } from '../dto/invoice-statement.dto'
import { InvoiceStatement } from '../entity/invoice-statement.entity'
import { InvoiceStatementRepository } from '../repository/invoice-statement.repository'

/** Lo que se graba de una invoice de WO (las 19 columnas del INSERT de legacy, T3). */
export type NewWoInvoiceStatement = {
  idDealer: number
  idDealerProvider: number
  idDepartment: number | null
  idInvoiceService: number | null
  idAuthor: number
  invoicePrefix: string
  invoiceNro: number
  fullNro: string
  statementType: number
  fechaDesde: string
  fechaHasta: string
  invoiceServiceSelRel: string | null
  po: string | null
  /** La regla del schedule que la creó (plan-schedule-billing-v0, D1); sin valor, nulo como la pantalla. */
  idInvoiceStatementSchedule?: number | null
}

/** `INVOICE_STATEMENT`. Lo llama el orquestador dentro de su transacción. */
@Injectable()
export class InvoiceStatementService extends GlobalBaseService<InvoiceStatement, InvoiceStatementQueryDto> {
  constructor(@Inject(InvoiceStatementRepository) private readonly repository: InvoiceStatementRepository) {
    super()
  }

  protected getRepository(): InvoiceStatementRepository {
    return this.repository
  }

  /** Inserta la invoice y devuelve su id. `discount`, `discount_detail`, notas y `tax` van nulos; schedule, si viene. */
  async insertWoStatement(data: NewWoInvoiceStatement): Promise<number> {
    const result = await this.repository.insert({
      idDealer: data.idDealer,
      idDealerProvider: data.idDealerProvider,
      idDepartment: data.idDepartment,
      idInvoiceService: data.idInvoiceService,
      idAuthor: data.idAuthor,
      idInvoiceStatementSchedule: data.idInvoiceStatementSchedule ?? null,
      invoiceServiceSelRel: data.invoiceServiceSelRel,
      invoicePrefix: data.invoicePrefix,
      invoiceNro: data.invoiceNro,
      fullNro: data.fullNro,
      po: data.po,
      invoiceNote: null,
      headerNote: null,
      tax: null,
      discount: null,
      discountDetail: null,
      statementType: data.statementType,
      fechaDesde: data.fechaDesde,
      fechaHasta: data.fechaHasta,
    })
    const id = Number(result.identifiers[0]?.id)
    if (!Number.isFinite(id) || id < 1) throw new Error('INSERT INVOICE_STATEMENT did not return an id')
    return id
  }

  /** Vuelve a activar una invoice eliminada (`estado` 0 → 1). Si no cambia exactamente una fila, error: nada a medias. */
  async reactivate(id: number): Promise<void> {
    const result = await this.repository.update({ id, estado: 0 }, { estado: 1 })
    if (result.affected !== 1) throw new Error(`INVOICE_STATEMENT ${id} was not reactivated`)
  }

  /**
   * Las invoices de una regla del schedule y un período (plan-schedule-billing-v0, D5 y D15): `id_invoice_statement_schedule`,
   * `fecha_desde` y `fecha_hasta` exactos. Con `includeDeleted`, también las eliminadas (`estado = 0`): una regla con
   * invoices de ese período, aunque las hayan eliminado, ya se generó y no se vuelve a generar.
   */
  async listBySchedulePeriod(
    idSchedule: number,
    dateFrom: string,
    dateTo: string,
    opts: { includeDeleted: boolean },
  ): Promise<Array<{ id: number; fullNro: string; estado: number }>> {
    const query = this.repository
      .createQueryBuilder('s')
      .select(['s.id', 's.fullNro', 's.estado'])
      .where('s.idInvoiceStatementSchedule = :idSchedule', { idSchedule })
      .andWhere('s.fechaDesde = :dateFrom', { dateFrom })
      .andWhere('s.fechaHasta = :dateTo', { dateTo })
    if (!opts.includeDeleted) query.andWhere('s.estado = 1')
    const rows = await query.orderBy('s.id', 'ASC').getMany()
    return rows.map((r) => ({ id: r.id, fullNro: r.fullNro, estado: Number(r.estado) }))
  }

  /**
   * De esas reglas, las que tienen alguna invoice activa con `fecha_hasta` en el rango (las «no recuperables» de D19:
   * dadas de baja que seguían facturando cerca de esa noche).
   */
  async schedulesWithInvoicesBetween(idsSchedule: number[], dateFrom: string, dateTo: string): Promise<Set<number>> {
    if (!idsSchedule.length) return new Set()
    const rows: Array<{ id_schedule: number | string }> = await this.repository
      .createQueryBuilder('s')
      .select('DISTINCT s.idInvoiceStatementSchedule', 'id_schedule')
      .where('s.idInvoiceStatementSchedule IN (:...ids)', { ids: idsSchedule })
      .andWhere('s.fechaHasta >= :dateFrom AND s.fechaHasta <= :dateTo', { dateFrom, dateTo })
      .andWhere('s.estado = 1')
      .getRawMany()
    return new Set(rows.map((r) => Number(r.id_schedule)))
  }
}
