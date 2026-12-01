import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm'

import { SrsEntityBase } from 'src/commons/entity/srs-entity-base'

/**
 * Legacy SRS: `BILLING_WO_REL`, lo que paga un cheque: una invoice entera (`id_statement`) o una línea
 * (`id_statement_inv_rel`), nunca las dos. Comparte el feature de su dueño (`*_REL`, `nest-feature-one-resource.mdc`).
 * Las columnas generadas de la migration 037 (`uq_statement`, `uq_statement_inv_rel`) no van: no se escriben.
 */
@Entity({ name: 'BILLING_WO_REL', synchronize: false })
export class BillingWoRel extends SrsEntityBase {
  @PrimaryGeneratedColumn({ name: 'id' })
  id!: number

  @Column({ name: 'id_billing', type: 'int' })
  idBilling!: number

  @Column({ name: 'id_statement', type: 'int', nullable: true })
  idStatement!: number | null

  @Column({ name: 'id_statement_inv_rel', type: 'int', nullable: true })
  idStatementInvRel!: number | null

  @Column({ name: 'nro_billed', type: 'tinyint' })
  nroBilled!: number
}
