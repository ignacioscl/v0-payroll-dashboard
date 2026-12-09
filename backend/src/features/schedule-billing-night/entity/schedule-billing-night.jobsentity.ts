import { Column, CreateDateColumn, DeleteDateColumn, Entity, PrimaryColumn, UpdateDateColumn } from 'typeorm'

import { utcDateTimeTransformer } from '../../../jobs/utc-datetime.transformer'

export type ScheduleBillingNightStatus = 'pending' | 'running' | 'done' | 'missed'

/**
 * `srssui5_srs_jobs.SCHEDULE_BILLING_NIGHT` (migration 043; plans/plan-schedule-billing-v0, D18): la noche pendiente
 * queda en la base, no en memoria. Clave = la fecha de Nueva York de esa noche, así que no extiende `EntityBase` (que
 * trae `id`), pero tiene sus tres columnas.
 */
@Entity({ name: 'SCHEDULE_BILLING_NIGHT', synchronize: false })
export class ScheduleBillingNight {
  /** YYYY-MM-DD */
  @PrimaryColumn({ name: 'run_date', type: 'date' })
  runDate!: string

  @Column({ name: 'status', type: 'enum', enum: ['pending', 'running', 'done', 'missed'] })
  status!: ScheduleBillingNightStatus

  /** UTC */
  @Column({ name: 'requested_at', type: 'datetime', transformer: utcDateTimeTransformer })
  requestedAt!: string

  /** UTC */
  @Column({ name: 'finished_at', type: 'datetime', nullable: true, transformer: utcDateTimeTransformer })
  finishedAt!: string | null

  @Column({ name: 'id_job_run', type: 'int', nullable: true })
  idJobRun!: number | null

  @CreateDateColumn()
  createdAt?: Date

  @UpdateDateColumn()
  updatedAt?: Date

  @DeleteDateColumn({ select: false, nullable: true })
  deletedAt?: Date
}
