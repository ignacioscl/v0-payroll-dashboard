'use client'

import * as React from 'react'
import type { RowSelectionState } from '@tanstack/react-table'
import { AlertTriangle, BellRing, ClipboardList, Repeat, UserPlus } from 'lucide-react'

import { PageHeading } from '@/components/layout/page-heading'
import { ReportRulesNotice } from '@/components/shared/report-rules-notice'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useFilters } from '@/lib/filter-context'
import { useTranslation } from '@/lib/i18n/locale-context'
import { formatDateParam } from '@/lib/ttk/map-header-filters'

import { useMock } from './mock-frame'
import { WORK_ORDERS } from './sample-data'
import { NoticeDialog } from './wo-dialogs'
import { NO_FILTERS, WoFiltersPanel, applyFilters } from './wo-filters'
import { WoTable } from './wo-table'

const REPETITIONS = [
  { id: 1, car: '2025 Honda Accord · 1HGCY2F57RA091346', wo: 'BFM10212', date: '11/27/2026', service: 'Interior Shampoo' },
  { id: 2, car: '2025 BMW 330i · WBA53FJ07RCP48312', wo: 'CRC02101', date: '11/26/2026', service: 'Full Detail' },
]
const CHIP = 'h-7 gap-1.5 px-2 text-xs'

/** La lista de Work Orders de la maqueta. Arriba de la tabla, dos renglones: el título con los avisos, y los filtros. */
export function WorkOrdersMock() {
  const { t } = useTranslation()
  const { selectedDealers, workOrdersDateRange } = useFilters()
  const { view, open } = useMock()
  const [filters, setFilters] = React.useState(NO_FILTERS)
  const [selection, setSelection] = React.useState<RowSelectionState>({})
  const [notice, setNotice] = React.useState<'reminders' | 'repetitions' | null>(null)
  const [onlyAdded, setOnlyAdded] = React.useState(false)
  const n = (key: string, params?: Record<string, string | number>) => t(`workOrders.notices.${key}`, params)

  const from = formatDateParam(workOrdersDateRange?.from)
  const to = formatDateParam(workOrdersDateRange?.to)
  const rows = React.useMemo(
    () =>
      applyFilters(WORK_ORDERS, filters, selectedDealers, { from, to }).filter((w) => !onlyAdded || w.services.some((s) => s.addedBy)),
    [filters, selectedDealers, onlyAdded, from, to],
  )
  const requiredEmpty = rows.filter((w) => (w.roRequired && !w.ro) || (w.poRequired && !w.po)).length
  const added = WORK_ORDERS.filter((w) => w.services.some((s) => s.addedBy)).length
  const reminders = ['Lot Wash', 'Showroom Dusting'].map((service, id) => ({ id, car: '', wo: '', date: '', service: n('reminder', { service }) }))

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <PageHeading
        title={t('workOrders.title')}
        icon={<ClipboardList />}
        variant="info"
        titleAside={<ReportRulesNotice screen="workOrders" />}
        className="items-center"
        actions={
          view !== 'dealer' ? (
            <>
              <Button type="button" variant="outline" size="sm" className={`${CHIP} border-destructive/40 text-destructive hover:text-destructive`} onClick={() => setNotice('reminders')}>
                <BellRing className="size-3.5" />
                {n('viewReminders', { n: reminders.length })}
              </Button>
              {requiredEmpty > 0 ? (
                <Badge variant="outline" className="h-7 gap-1.5 border-amber-500/40 bg-amber-500/10 px-2 text-xs text-amber-800">
                  <AlertTriangle className="size-3.5" />
                  {n('requiredEmpty', { n: requiredEmpty })}
                </Badge>
              ) : null}
              <Button type="button" variant={onlyAdded ? 'default' : 'outline'} size="sm" className={CHIP} aria-pressed={onlyAdded} onClick={() => setOnlyAdded(!onlyAdded)}>
                <UserPlus className="size-3.5" />
                {n('servicesAdded', { n: added })}
              </Button>
              <Button type="button" variant="outline" size="sm" className={CHIP} onClick={() => setNotice('repetitions')}>
                <Repeat className="size-3.5" />
                {n('repetition', { n: REPETITIONS.length })}
              </Button>
            </>
          ) : null
        }
      />
      <WoFiltersPanel value={filters} onChange={setFilters} />
      <WoTable
        rows={rows}
        dealersSelected={selectedDealers.length > 0}
        byCompleted={Boolean(filters.flags.byCompleted)}
        selection={selection}
        onSelectionChange={setSelection}
        open={open}
      />
      {notice ? (
        <NoticeDialog
          title={n(notice === 'reminders' ? 'remindersTitle' : 'repetitionTitle')}
          rows={notice === 'reminders' ? reminders : REPETITIONS}
          close={() => setNotice(null)}
        />
      ) : null}
    </div>
  )
}
