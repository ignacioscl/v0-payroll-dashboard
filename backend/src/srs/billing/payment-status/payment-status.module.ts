import { Module } from '@nestjs/common'

import { PaymentStatusRefreshJob } from './payment-status-refresh.job'
import { PaymentStatusWriter } from './payment-status.writer'

/**
 * El estado de pago de cada invoice (migration 038, plans/plan-reconciliations-v0 §7): el writer, que usan el job y la
 * conciliación, y el job `payment-status-refresh`, que registra `JobsModule`. Conexión principal.
 */
@Module({
  providers: [PaymentStatusWriter, PaymentStatusRefreshJob],
  exports: [PaymentStatusWriter, PaymentStatusRefreshJob],
})
export class PaymentStatusModule {}
