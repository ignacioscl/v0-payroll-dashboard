'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Menu, SlidersHorizontal } from 'lucide-react'
import type { DateRange } from 'react-day-picker'
import { EmployeeSearchInput } from '@/components/filters/employee-search-input'
import { useFilters } from '@/lib/filter-context'
import { usePathname } from 'next/navigation'
import { DateRangePicker } from '@/components/filters/date-range-picker'
import { DealerMultiSelect } from '@/components/filters/dealer-multi-select'
import { IncomeYearFilter } from '@/components/filters/income-year-filter'
import { ClosingPeriodFilter } from '@/components/filters/closing-period-filter'
import { closingScopeOfPath } from '@/hooks/use-closing-pay-periods'
import { SundayFilter } from '@/components/filters/sunday-filter'
import { DistrictMultiSelect } from '@/components/filters/district-multi-select'
import { getDefaultDateRange } from '@/lib/filters/date-range-presets'
import { resolveOpenRange, type InvoiceDateMode } from '@/lib/filters/date-range-open-ends'
import { useSrsDealers } from '@/hooks/use-srs-dealers'
import { useSidebar } from '@/lib/sidebar-context'
import { cn } from '@/lib/utils'
import { NotificationsPopover } from './notifications-popover'
import { HeaderActionsSlot } from './header-actions'
import { getHeaderFilters, WO_DATE_TRIGGER } from '@/lib/header-filters'
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Button } from '@/components/ui/button'
import { useTranslation } from '@/lib/i18n/locale-context'

export function Header() {
  const { t } = useTranslation()
  const pathname = usePathname()
  const { collapsed, setMobileOpen } = useSidebar()
  const { dealers: allDealerOptions, loading: dealersLoading } = useSrsDealers()
  const {
    selectedDealers,
    setSelectedDealers,
    dealerIdAllowList,
    dateRange,
    setDateRange,
    woDealers,
    setWoDealers,
    woDateRange,
    setWoDateRange,
    woDateRequest,
    invoiceDateFrom,
    invoiceDateTo,
    setInvoiceDateFrom,
    setInvoiceDateTo,
    invoiceDateMode,
    setInvoiceDateMode,
    invoiceIgnorePeriod,
    setInvoiceIgnorePeriod,
    invoiceIgnorePeriodLocked,
    closingPayPeriodMode,
  } = useFilters()
  const dealerOptions = useMemo(() => {
    if (!dealerIdAllowList || dealerIdAllowList.length === 0) return allDealerOptions
    const allow = new Set(dealerIdAllowList)
    return allDealerOptions.filter((d) => allow.has(d.id))
  }, [allDealerOptions, dealerIdAllowList])
  const didSanitizeDealers = useRef(false)
  const [filtersOpen, setFiltersOpen] = useState(false)

  useEffect(() => {
    if (didSanitizeDealers.current || dealerOptions.length === 0) return
    didSanitizeDealers.current = true

    setSelectedDealers((prev) => {
      if (prev.length === 0) return prev
      const valid = new Set(dealerOptions.map((d) => d.id))
      return prev.filter((id) => valid.has(id))
    })
  }, [dealerOptions, setSelectedDealers])

  // Invoices guarda el período como dos fechas sueltas (fecha_desde / fecha_hasta del
  // statement); el picker compartido habla en rangos. Se traduce acá y nadie más se entera.
  const invoiceRange = useMemo<DateRange | undefined>(
    () => (invoiceDateFrom ? { from: invoiceDateFrom, to: invoiceDateTo } : undefined),
    [invoiceDateFrom, invoiceDateTo],
  )
  const setInvoiceRange = useCallback(
    (next: DateRange | undefined, mode: InvoiceDateMode = 'range') => {
      // «From» / «Until»: el extremo abierto se convierte acá en una fecha concreta (hoy o
      // 01/01/2015) y modo y fechas se escriben juntos, así nunca quedan desparejos.
      if (mode !== 'range' && next?.from) {
        const resolved = resolveOpenRange(mode, next.from)
        setInvoiceDateFrom(resolved.from)
        setInvoiceDateTo(resolved.to)
        setInvoiceDateMode(mode)
        return
      }
      // Sin fechas el listado no carga (el backend exige fechaDesde/fechaHasta aunque se
      // ignore el período), así que «Clear» vuelve al rango por defecto, igual que
      // `clearFilters()`. Si no, limpiar dejaría la pantalla en un cartel sin salida.
      const range = next?.from ? next : getDefaultDateRange()
      setInvoiceDateFrom(range.from)
      // Un solo día elegido = desde y hasta el mismo día, no un "hasta" vacío.
      setInvoiceDateTo(range.to ?? range.from)
      setInvoiceDateMode('range')
    },
    [setInvoiceDateFrom, setInvoiceDateTo, setInvoiceDateMode],
  )

  // Qué filtros van en cada pantalla: una tabla por ruta (lib/header-filters.ts; plans/plan-buenas-practicas-v0, 4.7).
  const filters = getHeaderFilters(pathname)
  // Monthly Closing o Window Tint Closing: el combo de quincenas pide la lista con el permiso de la pantalla.
  const closingScope = closingScopeOfPath(pathname)
  // WO to be Billed: su propio dealer (de a uno) y su rango (lib/header-filters.ts, `woToBeBilled`).
  const woHeader = filters.dealer === 'woToBeBilled'
  const dealerValue = woHeader ? woDealers : selectedDealers
  const onDealerChange = woHeader ? setWoDealers : setSelectedDealers
  // «Generate Invoice» sin rango (WO to be Billed): se abre el calendario. En celular está en la hoja de filtros: se
  // abre la hoja y, cuando el calendario ya se dibujó, se abre él.
  const handledWoDateRequest = useRef(woDateRequest)
  useEffect(() => {
    if (woDateRequest === handledWoDateRequest.current) return
    handledWoDateRequest.current = woDateRequest
    if (!woHeader) return
    const visibleTrigger = () =>
      [...document.querySelectorAll<HTMLButtonElement>(`[data-date-trigger="${WO_DATE_TRIGGER}"]`)].find(
        (el) => el.offsetParent !== null,
      )
    const open = (el: HTMLButtonElement) => {
      el.scrollIntoView({ block: 'nearest' })
      el.focus()
      el.click()
    }
    const now = visibleTrigger()
    if (now) {
      open(now)
      return
    }
    setFiltersOpen(true)
    let tries = 0
    const timer = window.setInterval(() => {
      const el = visibleTrigger()
      if (el || ++tries > 40) {
        window.clearInterval(timer)
        if (el) open(el)
      }
    }, 50)
    return () => window.clearInterval(timer)
  }, [woDateRequest, woHeader])

  // El eje pendiente/corregido NO vive acá: a ~1000px esta fila ya tiene cinco
  // controles de ancho fijo y el quinto se desbordaba sobre el botón de la
  // derecha. Vive en cada pantalla, junto a lo que gobierna (ErrorStatusToggle).

  // Count active filters for mobile badge
  const activeFilterCount =
    (dealerValue.length > 0 ? 1 : 0) +
    (filters.date
      ? filters.date === 'woToBeBilled'
        ? woDateRange?.from
          ? 1
          : 0
        : filters.date === 'invoice'
        ? invoiceIgnorePeriod || invoiceIgnorePeriodLocked || invoiceRange?.from
          ? 1
          : 0
        : dateRange?.from
          ? 1
          : 0
      : 0)

  const invoiceRangeProps = {
    value: invoiceRange,
    onChange: setInvoiceRange,
    // Range / From / Until: solo Invoices (plans/plan-payroll-spend §1 bis).
    openEnds: true,
    mode: invoiceDateMode,
    ignorable: true,
    ignored: invoiceIgnorePeriod,
    onIgnoredChange: setInvoiceIgnorePeriod,
    ignoreLocked: invoiceIgnorePeriodLocked,
    ignoreHint: invoiceIgnorePeriodLocked
      ? t('invoices.filterIgnoreDatesForced')
      : t('invoices.filterIgnoreDatesTooltip'),
  }

  return (
    <>
      <header
        className={cn(
          'fixed right-0 top-0 z-(--z-header) flex h-16 items-center justify-between gap-2 border-b border-border bg-card/80 px-4 backdrop-blur-xl transition-all duration-200 ease-in-out',
          // Mobile: full width. Desktop: offset by sidebar.
          'left-0',
          collapsed ? 'md:left-[72px]' : 'md:left-[260px]'
        )}
      >
        {/* Mobile left: hamburger */}
        <button
          className="flex md:hidden h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
          onClick={() => setMobileOpen(true)}
          aria-label={t('layout.openMenu')}
        >
          <Menu className="h-5 w-5" />
        </button>

        {/* Desktop filters */}
        <div className="hidden md:flex min-w-0 flex-1 items-center gap-2">
          {filters.search ? (
            <EmployeeSearchInput
              // Monthly Closing y Window Tint Closing: con «By pay period» la fila tiene un switch más; a 1024 px con el
              // menú abierto el buscador cede ancho (hasta 144 px) en vez de empujar la campana (CODE-review M3).
              className={cn('w-56 lg:w-64', filters.date === 'month' ? 'min-w-36 shrink' : 'shrink-0')}
            />
          ) : null}

          {filters.district ? (
            <DistrictMultiSelect className="w-[170px] shrink-0" />
          ) : null}

          <DealerMultiSelect
            dealers={dealerOptions}
            value={dealerValue}
            onChange={onDealerChange}
            single={woHeader}
            loading={dealersLoading}
            className="w-[200px] shrink-0"
          />

          {filters.date ? (
            filters.date === 'invoice' ? (
              <DateRangePicker {...invoiceRangeProps} className="shrink-0" />
            ) : filters.date === 'year' ? (
              <IncomeYearFilter className="shrink-0" />
            ) : filters.date === 'month' ? (
              <ClosingPeriodFilter scope={closingScope} className="min-w-0 shrink" />
            ) : filters.date === 'sunday' ? (
              <SundayFilter className="shrink-0" withLabel />
            ) : filters.date === 'woToBeBilled' ? (
              <DateRangePicker value={woDateRange} onChange={setWoDateRange} triggerMarker={WO_DATE_TRIGGER} />
            ) : (
              <DateRangePicker
                value={dateRange}
                onChange={setDateRange}
                maxRangeYears={filters.maxRangeYears}
              />
            )
          ) : null}

        </div>

        {/* Right side */}
        <div className="flex shrink-0 items-center gap-2">
          <HeaderActionsSlot />

          {/* Mobile: filter button */}
          <button
            className="relative flex md:hidden h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-muted-foreground hover:bg-accent hover:text-foreground transition-colors"
            onClick={() => setFiltersOpen(true)}
            aria-label={t('filters.openFilters')}
          >
            <SlidersHorizontal className="h-5 w-5" />
            {activeFilterCount > 0 && (
              <span className="absolute top-1 right-1 flex h-4 w-4 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground leading-none">
                {activeFilterCount}
              </span>
            )}
          </button>

          <NotificationsPopover />
        </div>
      </header>

      {/* Mobile filters sheet */}
      <Sheet open={filtersOpen} onOpenChange={setFiltersOpen}>
        <SheetContent aria-describedby={undefined} side="bottom" className="h-auto rounded-t-2xl pb-8">
          <SheetHeader className="pb-4">
            <SheetTitle>{t('punch.filterPanelTitle')}</SheetTitle>
          </SheetHeader>

          <div className="flex flex-col gap-4 px-4">
            {/* Search */}
            {filters.search ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-muted-foreground">{t('common.search')}</span>
                <EmployeeSearchInput className="w-full" />
              </div>
            ) : null}

            {/* Dealers */}
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium text-muted-foreground">{t('dealer.labelPlural')}</span>
              <DealerMultiSelect
                dealers={dealerOptions}
                value={dealerValue}
                onChange={onDealerChange}
                single={woHeader}
                loading={dealersLoading}
                className="w-full"
              />
            </div>

            {/* Date range / invoice period — hidden on Roles */}
            {filters.date ? (
              <div className="flex flex-col gap-1.5">
                <span className="text-sm font-medium text-muted-foreground">
                  {filters.date === 'month'
                    ? closingPayPeriodMode
                      ? t('monthlyClosing.payPeriodsSection')
                      : t('monthlyClosing.month')
                    : filters.date === 'sunday'
                      ? t('openInvoices.asOf')
                      : t('filters.dateRange')}
                </span>
                {filters.date === 'invoice' ? (
                  <DateRangePicker {...invoiceRangeProps} className="w-full min-w-0" />
                ) : filters.date === 'year' ? (
                  <IncomeYearFilter />
                ) : filters.date === 'month' ? (
                  <ClosingPeriodFilter scope={closingScope} stacked className="w-full" />
                ) : filters.date === 'sunday' ? (
                  <SundayFilter className="w-full" />
                ) : filters.date === 'woToBeBilled' ? (
                  <DateRangePicker value={woDateRange} onChange={setWoDateRange} triggerMarker={WO_DATE_TRIGGER} />
                ) : (
                  <DateRangePicker
                    value={dateRange}
                    onChange={setDateRange}
                    maxRangeYears={filters.maxRangeYears}
                  />
                )}
              </div>
            ) : null}


            <Button
              className="mt-2 w-full cursor-pointer"
              onClick={() => setFiltersOpen(false)}
            >
              <Check className="h-4 w-4" />
              {t('common.apply')}
            </Button>
          </div>
        </SheetContent>
      </Sheet>
    </>
  )
}
