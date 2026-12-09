import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm'

import { SrsEntityBase } from 'src/commons/entity/srs-entity-base'

/**
 * Legacy SRS: `INVOICE_STATEMENT_SCHEDULE`, la regla de Schedule Billing (DDL `srssui5_srs.sql`, `CREATE TABLE
 * INVOICE_STATEMENT_SCHEDULE`). Hoy la cargan la solapa de legacy y la lee el job `schedule-billing`
 * (plans/plan-schedule-billing-v0, §8.3). En la etapa 1, solo lectura.
 *
 * `has_include_zero`: después de la migration 043 (P3), 1 = incluye los servicios en $0 (antes era al revés).
 */
@Entity({ name: 'INVOICE_STATEMENT_SCHEDULE', synchronize: false })
export class InvoiceStatementSchedule extends SrsEntityBase {
  @PrimaryGeneratedColumn({ name: 'id' })
  id!: number

  @Column({ name: 'id_dealer_provider', type: 'int' })
  idDealerProvider!: number

  @Column({ name: 'id_dealer', type: 'int' })
  idDealer!: number

  @Column({ name: 'id_department', type: 'int', nullable: true })
  idDepartment!: number | null

  @Column({ name: 'id_invoice_service', type: 'int', nullable: true })
  idInvoiceService!: number | null

  @Column({ name: 'id_author', type: 'int' })
  idAuthor!: number

  @Column({ name: 'excecution_order', type: 'tinyint', unsigned: true })
  excecutionOrder!: number

  /** Semanal: día de la semana, 0 = domingo (`date('w')` de PHP). */
  @Column({ name: 'excecution_day', type: 'tinyint', unsigned: true, nullable: true })
  excecutionDay!: number | null

  /** 2 by Services, 3 Multi-Services, 4 Selected Services. */
  @Column({ name: 'statement_type', type: 'tinyint' })
  statementType!: number

  /** Report Type (solo tipo 3, lo usa el PDF). */
  @Column({ name: 'statement_subtype', type: 'tinyint', nullable: true })
  statementSubtype!: number | null

  /** 1 diaria, 2 semanal (3 «month» no corre nunca, como en legacy). */
  @Column({ name: 'schedule_interval', type: 'tinyint' })
  scheduleInterval!: number

  @Column({ name: 'has_include_zero', type: 'tinyint', unsigned: true })
  hasIncludeZero!: number

  /** Ids de `WORKFLOW` separados por coma; vacío = todos. */
  @Column({ name: 'ids_status_included', type: 'varchar', length: 32, nullable: true })
  idsStatusIncluded!: string | null

  @Column({ name: 'invoice_service_sel_rel', type: 'varchar', length: 4000, nullable: true })
  invoiceServiceSelRel!: string | null

  /** Direcciones separadas por coma. */
  @Column({ name: 'emails', type: 'varchar', length: 512, nullable: true })
  emails!: string | null

  /** 1 pdf, 2 xls, 3 los dos. */
  @Column({ name: 'attach_type', type: 'tinyint', unsigned: true })
  attachType!: number

  /** TIMESTAMP en la hora del server (Nueva York): 'YYYY-MM-DD HH:MM:SS' (dateStrings). */
  @Column({ name: 'create_date', type: 'timestamp' })
  createDate!: string

  @Column({ name: 'inactivate_date', type: 'timestamp', nullable: true })
  inactivateDate!: string | null

  @Column({ name: 'estado', type: 'tinyint' })
  estado!: number
}
