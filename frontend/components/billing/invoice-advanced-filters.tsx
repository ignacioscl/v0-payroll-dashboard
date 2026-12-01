'use client'

import * as React from 'react'

import { DatePicker } from '@/components/filters/date-picker'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { LookupMultiSelect } from '@/components/shared/lookup-multi-select'
import { WoNumberFilter } from '@/components/billing/wo-number-filter'
import {
  useInvoiceAuthorLookup,
  useInvoiceDepartmentLookup,
  useInvoiceServiceLookup,
} from '@/hooks/use-invoice-lookups'
import {
  remainingFilterIds,
  type InvoiceAdvancedFilterState,
} from '@/lib/invoice-advanced-filters'
import { fetchInvoiceList, INVOICE_FILTER_MAX_IDS } from '@/lib/srs-invoices-api'
import { cn } from '@/lib/utils'
import { useTranslation } from '@/lib/i18n/locale-context'

function FilterField({
  label,
  htmlFor,
  children,
  className,
}: {
  label: string
  htmlFor?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label htmlFor={htmlFor} className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </Label>
      {children}
    </div>
  )
}

function FilterLane({
  title,
  children,
}: {
  title: string
  children: React.ReactNode
}) {
  return (
    <section className="space-y-3 border-l-2 border-accent/30 pl-3.5">
      <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-accent/80">
        {title}
      </p>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">{children}</div>
    </section>
  )
}

export function InvoiceAdvancedFilters({
  value,
  onChange,
  idDealer,
  disabled,
  employeeWorkedCount = 0,
}: {
  value: InvoiceAdvancedFilterState
  onChange: (next: InvoiceAdvancedFilterState) => void
  idDealer: string
  disabled?: boolean
  /** Ids applied in «Employee worked» (lives in the deck), part of the joint id budget. */
  employeeWorkedCount?: number
}) {
  const { t } = useTranslation()
  const [deptOpen, setDeptOpen] = React.useState(false)
  const [svcOpen, setSvcOpen] = React.useState(false)
  const [authorOpen, setAuthorOpen] = React.useState(false)
  const [deptSearch, setDeptSearch] = React.useState('')
  const [svcSearch, setSvcSearch] = React.useState('')
  const [authorSearch, setAuthorSearch] = React.useState('')

  const deptQuery = useInvoiceDepartmentLookup(idDealer, deptSearch, deptOpen)
  const svcQuery = useInvoiceServiceLookup(
    idDealer,
    value.departmentIds,
    svcSearch,
    svcOpen,
  )
  const authorQuery = useInvoiceAuthorLookup(idDealer, authorSearch, authorOpen)

  const patch = (partial: Partial<InvoiceAdvancedFilterState>) => {
    onChange({ ...value, ...partial })
  }

  /** Blocks a draft that would push the joint id budget over the limit (D2). */
  const budgetCheck = (otherSelected: number) => (draft: number[]) => {
    const max = remainingFilterIds(INVOICE_FILTER_MAX_IDS, otherSelected)
    return draft.length > max
      ? t('common.lookupTooManySelected', { count: draft.length, max })
      : null
  }

  return (
    <div className="space-y-4 border-t border-border/60 pt-4">
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-xs font-medium text-foreground">{t('invoices.advancedFiltersTitle')}</p>
        <p className="text-[11px] text-muted-foreground">{t('invoices.advancedFiltersHint')}</p>
      </div>

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <FilterLane title={t('invoices.filterLaneWorkOrder')}>
          {/* El campo "Invoice #" vive sólo en la barra superior (invoice-filter-deck.tsx).
              Acá estaba duplicado, escribiendo el mismo estado y bajo el título de Work Order,
              donde se confundía con el campo "WO #" de al lado. */}
          <div className="flex items-center justify-between gap-3 sm:col-span-2">
            <Label htmlFor="inv-exact-match" className="text-xs text-muted-foreground">
              {t('invoices.filterExactMatch')}
            </Label>
            <Switch
              id="inv-exact-match"
              checked={value.exactMatch}
              onCheckedChange={(exactMatch) => patch({ exactMatch })}
              disabled={disabled}
            />
          </div>
          <FilterField label={t('invoices.filterWoLabel')} className="sm:col-span-2">
            <WoNumberFilter
              value={value.woNumbers}
              onChange={(woNumbers) => patch({ woNumbers })}
              disabled={disabled}
              idPrefix="inv-wo-filter"
              // Entra solo una WO que tiene alguna invoice de los dealers elegidos, de cualquier fecha, pagada o no, de
              // $0 o borrada (las fechas no cuentan con `ignorePeriod`).
              validate={
                idDealer
                  ? async (wo) => {
                      const r = await fetchInvoiceList({
                        fechaDesde: '2000-01-01',
                        fechaHasta: '2100-12-31',
                        ignorePeriod: true,
                        idDealer,
                        types: '',
                        wo,
                        includeZero: true,
                        deleted: 'all',
                        page: 1,
                        pageSize: 1,
                      })
                      return r.results.length ? null : t('invoices.filterWoNotFound', { wo })
                    }
                  : undefined
              }
            />
          </FilterField>
          <FilterField label={t('invoices.filterRoPoLabel')} htmlFor="inv-filter-ropo">
            <Input
              id="inv-filter-ropo"
              value={value.roPo}
              onChange={(e) => patch({ roPo: e.target.value })}
              placeholder={t('invoices.filterRoPoPlaceholder')}
              className="h-8 text-xs"
              disabled={disabled}
            />
          </FilterField>
          <FilterField label={t('invoices.filterStockLabel')} htmlFor="inv-filter-stock">
            <Input
              id="inv-filter-stock"
              value={value.stock}
              onChange={(e) => patch({ stock: e.target.value })}
              placeholder={t('invoices.filterStockPlaceholder')}
              className="h-8 text-xs"
              disabled={disabled}
            />
          </FilterField>
        </FilterLane>

        <FilterLane title={t('invoices.filterLaneOrganization')}>
          {/* District lives in the header, left of the dealer combo (legacy layout). */}
          <FilterField label={t('invoices.filterDepartmentLabel')}>
            <LookupMultiSelect
              options={deptQuery.data?.results ?? []}
              truncated={deptQuery.data?.truncated}
              // Cambiar departamentos limpia los servicios: no cuentan para este presupuesto.
              validateDraft={budgetCheck(value.authorIds.length + employeeWorkedCount)}
              value={value.departmentIds}
              onChange={(departmentIds) =>
                patch({
                  departmentIds,
                  serviceIds: [],
                })
              }
              onSearchChange={setDeptSearch}
              onOpenChange={setDeptOpen}
              placeholder={t('invoices.filterDepartmentPlaceholder')}
              loading={deptQuery.isFetching}
              disabled={disabled}
            />
          </FilterField>
          <FilterField label={t('invoices.filterServiceLabel')}>
            <LookupMultiSelect
              options={svcQuery.data?.results ?? []}
              truncated={svcQuery.data?.truncated}
              validateDraft={budgetCheck(
                value.departmentIds.length + value.authorIds.length + employeeWorkedCount,
              )}
              value={value.serviceIds}
              onChange={(serviceIds) => patch({ serviceIds })}
              onSearchChange={setSvcSearch}
              onOpenChange={setSvcOpen}
              placeholder={t('invoices.filterServicePlaceholder')}
              loading={svcQuery.isFetching}
              disabled={disabled}
            />
          </FilterField>
          <FilterField label={t('invoices.filterCreatedByLabel')} className="sm:col-span-2">
            <LookupMultiSelect
              options={authorQuery.data?.results ?? []}
              truncated={authorQuery.data?.truncated}
              validateDraft={budgetCheck(
                value.departmentIds.length + value.serviceIds.length + employeeWorkedCount,
              )}
              value={value.authorIds}
              onChange={(authorIds) =>
                patch({
                  authorIds,
                  authorsExclude: authorIds.length === 0 ? false : value.authorsExclude,
                  employeeId: null,
                  employeeLabel: null,
                })
              }
              onSearchChange={setAuthorSearch}
              onOpenChange={setAuthorOpen}
              placeholder={t('invoices.filterCreatedByPlaceholder')}
              loading={authorQuery.isFetching}
              disabled={disabled}
            />
          </FilterField>
          <div className="flex items-center justify-between gap-3 sm:col-span-2">
            <Label htmlFor="inv-authors-exclude" className="text-xs text-muted-foreground">
              {t('invoices.filterAuthorsExclude')}
            </Label>
            <Switch
              id="inv-authors-exclude"
              checked={value.authorsExclude}
              onCheckedChange={(authorsExclude) => patch({ authorsExclude })}
              disabled={disabled || value.authorIds.length === 0}
            />
          </div>
          {/* Batch/cron statements have no employee author, so they can only be
              reached with this toggle — the combo above lists employees only. */}
          <div className="flex items-center justify-between gap-3 sm:col-span-2">
            <Label htmlFor="inv-created-by-system" className="text-xs text-muted-foreground">
              {t('invoices.filterCreatedBySystem')}
            </Label>
            <Switch
              id="inv-created-by-system"
              checked={value.createdBySystem}
              onCheckedChange={(createdBySystem) => patch({ createdBySystem })}
              disabled={disabled}
            />
          </div>
        </FilterLane>

        <FilterLane title={t('invoices.filterLaneStatus')}>
          <FilterField label={t('invoices.filterCheckDateLabel')}>
            <DatePicker
              value={value.checkDate}
              onChange={(checkDate) => patch({ checkDate })}
              placeholder={t('invoices.filterCheckDatePlaceholder')}
              className="h-8 w-full min-w-0 text-xs"
              disabled={disabled}
            />
          </FilterField>
          <FilterField label={t('invoices.filterCheckNumberLabel')} htmlFor="inv-filter-check-num">
            <Input
              id="inv-filter-check-num"
              value={value.checkNumber}
              onChange={(e) => patch({ checkNumber: e.target.value })}
              placeholder={t('invoices.filterCheckNumberPlaceholder')}
              className="h-8 text-xs tabular-nums"
              disabled={disabled}
            />
          </FilterField>
          <div className="flex flex-col justify-end gap-3 sm:col-span-2">
            <div className="flex items-center gap-3 rounded-lg border border-border/70 bg-muted/20 px-3 py-2.5">
              <Switch
                id="inv-filter-overdue"
                checked={value.overdue}
                onCheckedChange={(overdue) => patch({ overdue })}
                disabled={disabled}
              />
              <Label htmlFor="inv-filter-overdue" className="cursor-pointer text-sm font-normal">
                {t('invoices.filterOverdueLabel')}
              </Label>
            </div>
          </div>
        </FilterLane>
      </div>
    </div>
  )
}
