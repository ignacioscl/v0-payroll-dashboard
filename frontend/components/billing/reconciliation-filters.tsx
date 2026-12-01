'use client'

import * as React from 'react'

import { FILTER_FIELD_LABEL, FilterPanel, type FilterPanelChip } from '@/components/shared/filter-panel'
import { SearchInput } from '@/components/shared/search-input'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Label } from '@/components/ui/label'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { ReconciliationStatusFilter } from '@/lib/srs-reconciliations-api'

/** Lo que filtra la lista de cheques, tal como lo edita el panel (los textos, sin el debounce). */
export interface ReconciliationFilterState {
  checkNumber: string
  amount: string
  total: string
  status: ReconciliationStatusFilter
  notes: string
}

/** Al entrar: Status = Pending, como abre hoy el historial de legacy (§2 fila 2). */
export const INITIAL_RECON_FILTERS: ReconciliationFilterState = {
  checkNumber: '',
  amount: '',
  total: '',
  status: '0',
  notes: '',
}

/** «Clear all»: todo vacío, también el Status (muestra todos). */
export const EMPTY_RECON_FILTERS: ReconciliationFilterState = { ...INITIAL_RECON_FILTERS, status: '' }

const MONEY_RE = /^-?\d{0,9}(\.\d{0,2})?$/
const DIGITS_RE = /^\d{0,64}$/

/**
 * Los filtros de Billing › Reconciliations (plans/plan-reconciliations-v0, T9): el panel común con chips y «Clear all»
 * en un solo cambio (R8 del molde). Check #, Amount, Total, Status y Notes, que viajan como datos del pedido (nada de
 * SQL del navegador). Los buscadores son el `SearchInput` común, con su X.
 */
export function ReconciliationFilters({
  value,
  onChange,
  disabled,
}: {
  value: ReconciliationFilterState
  onChange: (next: ReconciliationFilterState) => void
  disabled?: boolean
}) {
  const { t } = useTranslation()
  const set = (patch: Partial<ReconciliationFilterState>) => onChange({ ...value, ...patch })
  const statusLabel: Record<ReconciliationStatusFilter, string> = {
    '': t('reconciliations.status.all'),
    '0': t('reconciliations.status.pending'),
    '1': t('reconciliations.status.reconciled'),
  }

  const chips: FilterPanelChip[] = [
    ...(value.status !== ''
      ? [{ key: 'status', label: `${t('reconciliations.filters.status')}: ${statusLabel[value.status]}`, onRemove: () => set({ status: '' }) }]
      : []),
    ...(['checkNumber', 'amount', 'total', 'notes'] as const)
      .filter((key) => value[key].trim())
      .map((key) => ({
        key,
        label: `${t(`reconciliations.filters.${key}`)}: ${value[key].trim()}`,
        onRemove: () => set({ [key]: '' } as Partial<ReconciliationFilterState>),
      })),
  ]

  const textField = (key: 'checkNumber' | 'amount' | 'total' | 'notes', pattern: RegExp | null, max: number) => (
    <div key={key} className="min-w-0 space-y-1">
      <Label htmlFor={`recon-filter-${key}`} className={FILTER_FIELD_LABEL}>
        {t(`reconciliations.filters.${key}`)}
      </Label>
      <SearchInput
        id={`recon-filter-${key}`}
        value={value[key]}
        onValueChange={(next) => {
          if (pattern && !pattern.test(next)) return
          set({ [key]: next.slice(0, max) } as Partial<ReconciliationFilterState>)
        }}
        inputMode={key === 'amount' || key === 'total' ? 'decimal' : key === 'checkNumber' ? 'numeric' : undefined}
        maxLength={max}
        iconClassName="left-2.5 h-3.5 w-3.5"
        inputClassName="h-8 pl-8 text-xs"
        disabled={disabled}
      />
    </div>
  )

  return (
    <FilterPanel storageKey="reconciliations-filters-open" chips={chips} onClearAll={() => onChange(EMPTY_RECON_FILTERS)}>
      <div className="space-y-3">
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {textField('checkNumber', DIGITS_RE, 64)}
          {textField('amount', MONEY_RE, 14)}
          {textField('total', MONEY_RE, 14)}
          {textField('notes', null, 200)}
        </div>
        {/* El switch va en su fila, debajo de los campos, como Approved en WO to be Billed. */}
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border/60 pt-3">
          <div className="flex items-center gap-2">
            <span className={FILTER_FIELD_LABEL}>{t('reconciliations.filters.status')}</span>
            <SegmentedControl<'all' | '0' | '1'>
              value={value.status === '' ? 'all' : value.status}
              onValueChange={(v) => set({ status: v === 'all' ? '' : v })}
              options={[
                { value: '0', label: statusLabel['0'] },
                { value: '1', label: statusLabel['1'] },
                { value: 'all', label: statusLabel[''] },
              ]}
              aria-label={t('reconciliations.filters.status')}
            />
          </div>
        </div>
      </div>
    </FilterPanel>
  )
}
