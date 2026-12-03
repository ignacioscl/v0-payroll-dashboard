import { Column, Entity } from 'typeorm'

import { EntityBase } from '../../../commons/entity/entity-base'
import { utcDateTimeTransformer } from '../../../jobs/utc-datetime.transformer'

/**
 * `PAYROLL_SNAPSHOT_RECALC_REQUEST` (base de negocio, migration 041, plans/plan-piecework-desde-fecha T6): un pay period
 * que el job `payroll-snapshot` tiene que rehacer con force esa noche. Lo inserta legacy (la ficha, «piecework desde una
 * fecha»); el job lo lee y marca `done_at` / `id_job_run`. Nadie lo borra.
 */
@Entity({ name: 'PAYROLL_SNAPSHOT_RECALC_REQUEST', synchronize: false })
export class PayrollSnapshotRecalcRequest extends EntityBase {
  @Column({ name: 'id_contratista', type: 'int' })
  idContratista!: number

  /** YYYY-MM-DD: primer día del pay period pedido. */
  @Column({ name: 'desde', type: 'date' })
  desde!: string

  /** YYYY-MM-DD: último día del pay period pedido. */
  @Column({ name: 'hasta', type: 'date' })
  hasta!: string

  @Column({ name: 'id_usuario', type: 'int' })
  idUsuario!: number

  /** 'piecework_from_date' (la ficha). */
  @Column({ name: 'origen', type: 'varchar', length: 32 })
  origen!: string

  /** UTC; null = pendiente. */
  @Column({ name: 'done_at', type: 'datetime', nullable: true, transformer: utcDateTimeTransformer })
  doneAt!: string | null

  /** `srssui5_srs_jobs.JOB_RUN.id` de la corrida que lo hizo (otra base: sin FK). */
  @Column({ name: 'id_job_run', type: 'int', nullable: true })
  idJobRun!: number | null
}
