import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm'

import { SrsEntityBase } from 'src/commons/entity/srs-entity-base'

/**
 * Legacy SRS: `INVOICE_STATEMENT_SCH_SEL_SER_REL`, los servicios elegidos de una regla «Selected Services» (tipo 4).
 * Comparte el feature de su dueño (`*_REL`). Solo lectura en la etapa 1.
 */
@Entity({ name: 'INVOICE_STATEMENT_SCH_SEL_SER_REL', synchronize: false })
export class InvoiceStatementSchSelSerRel extends SrsEntityBase {
  @PrimaryGeneratedColumn({ name: 'id' })
  id!: number

  @Column({ name: 'id_statement_schedule', type: 'int' })
  idStatementSchedule!: number

  @Column({ name: 'id_inv_service', type: 'int' })
  idInvService!: number
}
