import { Column, Entity } from 'typeorm'

import { EntityBase } from '../../../commons/entity/entity-base'
import { utcDateTimeTransformer } from '../../../jobs/utc-datetime.transformer'

export type ScheduleBillingRunStatus = 'generated' | 'nothing' | 'blocked' | 'skipped' | 'failed'

/**
 * Estado del mail de la regla ese día (plans/plan-schedule-billing-v0, D6). `null` = la regla no tiene mail
 * (`blocked`, `skipped`, `failed`).
 */
export type ScheduleBillingMailStatus =
  | 'pending'
  | 'sending'
  | 'sent'
  | 'partial'
  | 'failed'
  | 'unknown'
  | 'suppressed'
  | 'no_recipients'

/** Resultado de un destinatario (D6). Solo `not_delivered` se reintenta solo. */
export type ScheduleBillingRecipientResult = 'sent' | 'blacklisted' | 'discarded' | 'not_delivered' | 'doubtful'

/**
 * `srssui5_srs_jobs.SCHEDULE_BILLING_RUN` (migration 043): una fila por regla y día (D5). `id_schedule` apunta a
 * `INVOICE_STATEMENT_SCHEDULE` de la base de negocio sin FK (otra base; ver worker-jobs.mdc).
 */
@Entity({ name: 'SCHEDULE_BILLING_RUN', synchronize: false })
export class ScheduleBillingRun extends EntityBase {
  @Column({ name: 'id_schedule', type: 'int' })
  idSchedule!: number

  /** YYYY-MM-DD, noche de Nueva York (`fecha_hasta` de las invoices). */
  @Column({ name: 'run_date', type: 'date' })
  runDate!: string

  @Column({ name: 'id_job_run', type: 'int', nullable: true })
  idJobRun!: number | null

  @Column({ name: 'status', type: 'enum', enum: ['generated', 'nothing', 'blocked', 'skipped', 'failed'] })
  status!: ScheduleBillingRunStatus

  @Column({ name: 'invoices', type: 'int', default: 0 })
  invoices!: number

  @Column({ name: 'work_orders', type: 'int', default: 0 })
  workOrders!: number

  @Column({ name: 'invoice_ids', type: 'varchar', length: 2000, nullable: true })
  invoiceIds!: string | null

  @Column({
    name: 'mail_status',
    type: 'enum',
    enum: ['pending', 'sending', 'sent', 'partial', 'failed', 'unknown', 'suppressed', 'no_recipients'],
    nullable: true,
  })
  mailStatus!: ScheduleBillingMailStatus | null

  /** JSON `{ "<email>": ScheduleBillingRecipientResult }`. */
  @Column({ name: 'mail_result', type: 'text', nullable: true })
  mailResult!: string | null

  @Column({ name: 'error', type: 'varchar', length: 1000, nullable: true })
  error!: string | null

  /** UTC */
  @Column({ name: 'started_at', type: 'datetime', nullable: true, transformer: utcDateTimeTransformer })
  startedAt!: string | null

  /** UTC */
  @Column({ name: 'finished_at', type: 'datetime', nullable: true, transformer: utcDateTimeTransformer })
  finishedAt!: string | null
}
