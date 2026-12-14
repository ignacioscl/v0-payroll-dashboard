'use client'

import { useEffect, useId, useMemo } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DealerMultiSelect } from '@/components/filters/dealer-multi-select'
import { MonthFilter } from '@/components/filters/month-filter'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { useClosingPayPeriods } from '@/hooks/use-closing-pay-periods'
import { useFilters } from '@/lib/filter-context'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { ClosingScope } from '@/lib/reports/monthly-closing-month'
import {
  MONTHLY_CLOSING_MAX_PAY_PERIODS,
  payPeriodLabel,
  payPeriodsEndingInMonth,
} from '@/lib/reports/monthly-closing-pay-periods'
import type { MonthlyClosingData } from '@/lib/srs-kpis-api'
import { cn } from '@/lib/utils'

/**
 * Combo de quincenas: wrapper fino sobre DealerMultiSelect (regla searchable-combobox: la multi-selección va por el
 * genérico), como `YearMultiSelect`: de la más nueva a la más vieja, sin «tildar todas», hasta 24.
 */
function PayPeriodMultiSelect({ scope, className }: { scope: ClosingScope; className?: string }) {
  const { t } = useTranslation()
  const { closingPayPeriods, setClosingPayPeriods, setClosingPayPeriodsPending } = useFilters()
  const list = useClosingPayPeriods(scope, true)
  const options = useMemo(
    () => (list.data ?? []).map((p) => ({ id: p.desde, label: payPeriodLabel(p) })),
    [list.data],
  )
  return (
    <DealerMultiSelect
      dealers={options}
      value={closingPayPeriods}
      onChange={(next) => {
        setClosingPayPeriodsPending(null)
        setClosingPayPeriods([...next].sort())
      }}
      keepOrder
      hideSelectAll
      loading={list.isLoading}
      loadingLabel={t('monthlyClosing.payPeriodsLoading')}
      placeholder={t('monthlyClosing.payPeriodsPlaceholder')}
      searchPlaceholder={t('monthlyClosing.payPeriodsSearch')}
      emptyLabel={t('monthlyClosing.payPeriodsNoResults')}
      manySelectedLabel={(count) => t('monthlyClosing.payPeriodsCount', { count })}
      allSelectedLabel={t('monthlyClosing.payPeriodsCount', { count: options.length })}
      maxSelected={MONTHLY_CLOSING_MAX_PAY_PERIODS}
      maxSelectedHint={t('monthlyClosing.payPeriodsMax', { count: MONTHLY_CLOSING_MAX_PAY_PERIODS })}
      className={cn('w-[220px] min-w-[150px]', className)}
    />
  )
}

/**
 * Filtro de fechas del header en Monthly Closing y Window Tint Closing (plans/plan-monthly-closing-quincena §2.2):
 * switch «By pay period», con la forma de `IncomeYearFilter`. Apagado, el combo del mes de siempre; prendido, el combo
 * de quincenas. Al prender se tildan siempre las quincenas que terminan en el mes puesto: las del reporte del mes si
 * ya está cargado, si no las de la lista cuando llega. Al apagar vuelve ese mes. `stacked`: en la hoja de filtros del
 * celular, el switch arriba del combo.
 */
export function ClosingPeriodFilter({
  scope,
  className,
  stacked = false,
}: {
  scope: ClosingScope
  className?: string
  stacked?: boolean
}) {
  const { t } = useTranslation()
  // Va en el encabezado y en la hoja de filtros del celular a la vez: un id por instancia.
  const switchId = useId()
  const queryClient = useQueryClient()
  const {
    closingMonth,
    closingPayPeriodMode,
    setClosingPayPeriodMode,
    setClosingPayPeriods,
    closingPayPeriodsPending,
    setClosingPayPeriodsPending,
  } = useFilters()
  const list = useClosingPayPeriods(scope, closingPayPeriodMode)

  // El switch se prendió sin el reporte del mes ni la lista: se tildan cuando llega la lista.
  useEffect(() => {
    if (!closingPayPeriodMode || closingPayPeriodsPending === null || !list.data) return
    setClosingPayPeriods(payPeriodsEndingInMonth(list.data, closingPayPeriodsPending).map((p) => p.desde).sort())
    setClosingPayPeriodsPending(null)
  }, [closingPayPeriodMode, closingPayPeriodsPending, list.data, setClosingPayPeriods, setClosingPayPeriodsPending])

  const onModeChange = (on: boolean) => {
    if (on) {
      // Las de `periods` del reporte del mes que ya está en pantalla: son justo las que terminan en el mes.
      const loaded = queryClient
        .getQueriesData<MonthlyClosingData>({ queryKey: ['srs-report', 'monthly-closing'] })
        .map(([, d]) => d)
        .find((d) => d && d.scope === scope && d.month === closingMonth)
      const fromList = list.data ? payPeriodsEndingInMonth(list.data, closingMonth) : null
      const known = loaded ? loaded.periods : fromList
      if (known) {
        setClosingPayPeriods(known.map((p) => p.desde).sort())
        setClosingPayPeriodsPending(null)
      } else {
        setClosingPayPeriods([])
        setClosingPayPeriodsPending(closingMonth)
      }
    } else {
      setClosingPayPeriodsPending(null)
    }
    setClosingPayPeriodMode(on)
  }

  return (
    <div
      className={cn(
        // Sin wrap: el header tiene alto fijo. Con poco ancho cede el combo (hasta 150 px), no el switch.
        stacked ? 'flex min-w-0 flex-col items-stretch gap-2' : 'flex min-w-0 items-center gap-2',
        className,
      )}
    >
      <div className="flex shrink-0 items-center gap-2">
        <Switch id={switchId} checked={closingPayPeriodMode} onCheckedChange={onModeChange} />
        <Label htmlFor={switchId} className="cursor-pointer whitespace-nowrap text-sm font-normal">
          {t('monthlyClosing.byPayPeriod')}
        </Label>
      </div>
      {closingPayPeriodMode ? (
        <PayPeriodMultiSelect scope={scope} className={stacked ? 'w-full' : 'min-w-[150px] shrink'} />
      ) : (
        <MonthFilter className={stacked ? 'w-full' : 'min-w-[150px] shrink'} />
      )}
    </div>
  )
}
