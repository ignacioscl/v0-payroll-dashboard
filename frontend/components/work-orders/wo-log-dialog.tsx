'use client'

import { History } from 'lucide-react'

import { SimpleTable, WoLoadState, WoWindow } from '@/components/work-orders/wo-ui'
import { useWorkOrderLog } from '@/hooks/use-work-orders'
import { woUsDateTime } from '@/lib/format-db-datetime'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'
import { woLogChangeText } from '@/lib/work-orders/wo-windows'

/**
 * El historial de cambios de una WO (plans/plan-wo-v0-e1-lista, T9; D-H y §16 M4), como en la maqueta: los 100
 * movimientos más nuevos de viejo a nuevo, con el tiempo desde el anterior, y arriba la antigüedad total («—» si la WO
 * está Completed y no tiene fecha de Done). El texto de cada cambio llega con HTML de legacy y se muestra como texto.
 */
export function WoLogDialog({ row, onClose }: { row: Pick<WorkOrderRow, 'id' | 'fullNro'>; onClose: () => void }) {
  const { t } = useTranslation()
  const log = (key: 'title' | 'change' | 'author' | 'date' | 'elapsed' | 'source' | 'total' | 'empty', params?: Record<string, string | number>) =>
    t(`workOrders.log.${key}`, params)
  const { data, isPending, isError } = useWorkOrderLog(row.id)
  const rows = data?.rows ?? []
  return (
    <WoWindow
      icon={History}
      title={log('title', { wo: row.fullNro })}
      subtitle={data ? <span data-testid="wo-log-total">{log('total', { age: data.totalAge?.label || '—' })}</span> : undefined}
      onClose={onClose}
    >
      <WoLoadState loading={isPending} failed={isError} empty={rows.length === 0} emptyText={log('empty')}>
        <SimpleTable
          tableId="work-orders-log"
          flex="change"
          rows={rows}
          columns={[
            { id: 'change', title: log('change'), size: 200, cell: (r) => <span className="whitespace-pre-line">{woLogChangeText(r.change)}</span> },
            { id: 'author', title: log('author'), size: 130, cell: (r) => r.author || '—' },
            { id: 'date', title: log('date'), size: 150, cell: (r) => woUsDateTime(r.date) },
            { id: 'age', title: log('elapsed'), size: 140, cell: (r) => r.age?.label || '—' },
            { id: 'source', title: log('source'), size: 80, cell: (r) => r.source || '—' },
          ]}
        />
      </WoLoadState>
    </WoWindow>
  )
}
