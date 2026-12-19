'use client'

import { DatePicker } from '@/components/filters/date-picker'
import { useFilters } from '@/lib/filter-context'
import { useTranslation } from '@/lib/i18n/locale-context'
import { localDateToYmd, todayNyYmd, ymdToLocalDate } from '@/lib/reports/open-invoices-dates'
import { cn } from '@/lib/utils'

/**
 * Filtro «As of» del header en Open Invoices (plans/plan-reporte-javier §4.3): reemplaza al calendario de rango en esa
 * ruta, como `MonthFilter` en Monthly Closing. Cualquier día que no sea futuro (pedido de Tammy, Auto Wax, 18/12/2026:
 * plans/plan-wo-not-invoiced-y-bug-buscador-recurring, parte D; antes, solo domingos), siempre con valor (sin «Clear»).
 * Abre en el último domingo (`filter-context.tsx`).
 */
export function AsOfFilter({ className, withLabel }: { className?: string; withLabel?: boolean }) {
  const { t } = useTranslation()
  const { openInvoicesAsOf, setOpenInvoicesAsOf } = useFilters()
  const picker = (
    <DatePicker
      className={cn(!withLabel && className)}
      value={openInvoicesAsOf ? ymdToLocalDate(openInvoicesAsOf) : undefined}
      onChange={(d) => {
        if (d) setOpenInvoicesAsOf(localDateToYmd(d))
      }}
      toDate={ymdToLocalDate(todayNyYmd())}
      hideClear
    />
  )
  if (!withLabel) return picker
  return (
    <span className={cn('flex items-center gap-2', className)}>
      <span className="whitespace-nowrap text-sm text-muted-foreground">{t('openInvoices.asOf')}</span>
      {picker}
    </span>
  )
}
