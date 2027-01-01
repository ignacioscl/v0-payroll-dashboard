'use client'

import { History } from 'lucide-react'

import { SimpleTable, WoLoadState, WoWindow } from '@/components/work-orders/wo-ui'
import { woUsDateTime } from '@/lib/format-db-datetime'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRepetition } from '@/lib/srs-work-orders-api'
import { woRepetitionCar, woServicesLine } from '@/lib/work-orders/wo-windows'

/**
 * «Recurrent Service Reminder» (plans/plan-wo-v0-e1-lista, T10; L-123): las WO con servicios a repetir, con Car, WO #,
 * Date y Service, como en la maqueta. La WO se muestra por su número, nunca por el id interno.
 */
export function WoRepetitionsDialog({ repetitions, onClose }: { repetitions: WorkOrderRepetition[]; onClose: () => void }) {
  const { t } = useTranslation()
  return (
    <WoWindow tone="amber" icon={History} title={t('workOrders.notices.repetitionTitle')} size="medium" onClose={onClose}>
      <WoLoadState loading={false} failed={false} empty={repetitions.length === 0} emptyText={t('workOrders.notices.repetitionEmpty')}>
        <SimpleTable
          tableId="work-orders-repetitions"
          flex="service"
          rows={repetitions}
          columns={[
            { id: 'car', title: t('workOrders.notices.car'), size: 190, cell: (r) => woRepetitionCar(r) },
            { id: 'wo', title: t('workOrders.columns.wo'), size: 95, cell: (r) => r.fullNro },
            { id: 'date', title: t('workOrders.columns.date'), size: 95, cell: (r) => woUsDateTime(r.createdAt) },
            { id: 'service', title: t('workOrders.notices.service'), size: 150, cell: (r) => woServicesLine(r.services) },
          ]}
        />
      </WoLoadState>
    </WoWindow>
  )
}
