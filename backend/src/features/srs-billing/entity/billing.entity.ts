import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm'

import { SrsEntityBase } from 'src/commons/entity/srs-entity-base'

/** `BILLING.workflow`: 0 Pending (borrador), 1 Reconciled (confirmado) (`Billing.php:45-46`). */
export const BILLING_WORKFLOW_PENDING = 0
export const BILLING_WORKFLOW_RECONCILED = 1

/**
 * Legacy SRS: `BILLING`, el cheque (plans/plan-reconciliations-v0, T3). Conexión principal: la escribe la conciliación
 * de PRO. Las columnas del INSERT de legacy (`BillingDao.php:453-454`); `workflow`, `estado` y `fecha_alta` quedan con el
 * default del DDL. La lectura de Collections usa su propia entity (`billing.srsentity.ts`, conexión `srs`).
 */
@Entity({ name: 'BILLING', synchronize: false })
export class Billing extends SrsEntityBase {
  @PrimaryGeneratedColumn({ name: 'id' })
  id!: number

  @Column({ name: 'id_autor', type: 'int' })
  idAutor!: number

  @Column({ name: 'id_dealer_provider', type: 'int' })
  idDealerProvider!: number

  @Column({ name: 'id_dealer', type: 'int' })
  idDealer!: number

  @Column({ name: 'check_number', type: 'varchar', length: 64, nullable: true })
  checkNumber!: string | null

  @Column({ name: 'amount', type: 'decimal', precision: 10, scale: 2, nullable: true })
  amount!: string | null

  @Column({ name: 'observation', type: 'varchar', length: 4000, nullable: true })
  observation!: string | null

  @Column({ name: 'fecha', type: 'date' })
  fecha!: string

  @Column({ name: 'fecha_alta', type: 'date', insert: false, update: false })
  fechaAlta?: string

  @Column({ name: 'workflow', type: 'tinyint', default: BILLING_WORKFLOW_PENDING })
  workflow!: number

  @Column({ name: 'is_partial', type: 'tinyint', default: 0 })
  isPartial!: number

  @Column({ name: 'estado', type: 'tinyint', unsigned: true, default: 1 })
  estado!: number
}
