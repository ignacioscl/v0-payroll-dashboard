'use client'

import * as React from 'react'
import { BellRing } from 'lucide-react'

import { SimpleTable, WoWindow } from '@/components/work-orders/wo-ui'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderReminder } from '@/lib/srs-work-orders-api'
import { woReminderKey } from '@/lib/work-orders/wo-notices'

/**
 * Todos los Service Reminders (plans/plan-wo-v0-e1-lista, T10; L-122): la ventana que abre «Reminders (N)» cuando hay más
 * de tres, como en la maqueta: un renglón por recordatorio con el texto del cartel.
 */
export function WoRemindersDialog({ reminders, onClose }: { reminders: WorkOrderReminder[]; onClose: () => void }) {
  const { t } = useTranslation()
  // Las filas, el mismo arreglo mientras no cambien los recordatorios: la tabla toma un arreglo nuevo como datos nuevos.
  const rows = React.useMemo(
    () => reminders.map((r) => ({ id: woReminderKey(r), text: t('workOrders.notices.reminder', { service: r.name }) })),
    [reminders, t],
  )
  return (
    <WoWindow tone="amber" icon={BellRing} title={t('workOrders.notices.remindersTitle')} size="medium" onClose={onClose}>
      <SimpleTable
        tableId="work-orders-reminders"
        flex="service"
        rows={rows}
        columns={[{ id: 'service', title: t('workOrders.notices.service'), size: 150, cell: (r) => r.text }]}
      />
    </WoWindow>
  )
}
