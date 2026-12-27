'use client'

import * as React from 'react'

import { FILTER_FIELD_LABEL, FilterPanel, type FilterPanelChip } from '@/components/shared/filter-panel'
import { LookupMultiSelect } from '@/components/shared/lookup-multi-select'
import { SearchableCombobox } from '@/components/shared/searchable-combobox'
import { SearchInput } from '@/components/shared/search-input'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useTranslation } from '@/lib/i18n/locale-context'

import { CONTACTS, DEPARTMENTS, SERVICES, WO_STATUSES, dealerName, type MockWo } from './sample-data'

const TEXT_KEYS = ['vin', 'stock', 'wo', 'price', 'ro', 'po', 'tag'] as const
const CONTACT_KEYS = ['salesperson', 'advisor', 'technician'] as const
const FLAG_KEYS = [
  'ownWo', 'withoutPhoto', 'deleted', 'byCompleted', 'withoutPo', 'withoutRo', 'withoutStock',
  'surveyResponse', 'surveyIgnored', 'surveyText', 'servicesOut',
] as const
/** No filtran la lista: cambian lo que ofrecen los combos. No llevan chip. */
const LOOKUP_KEYS = ['showDeletedDepartments', 'showDeletedServices'] as const
const APPROVED_KEYS = ['approvedYes', 'approvedNo', 'inspectedYes', 'inspectedNo'] as const

type TextKey = (typeof TEXT_KEYS)[number]
type ContactKey = (typeof CONTACT_KEYS)[number]
type FlagKey = (typeof FLAG_KEYS)[number]

export type WoFilters = {
  text: Partial<Record<TextKey, string>>
  contact: Partial<Record<ContactKey, number>>
  flags: Partial<Record<FlagKey, boolean>>
  status: number[]
  departments: number[]
  services: number[]
  approved: '' | (typeof APPROVED_KEYS)[number]
  paid: 'all' | 'paidYes' | 'paidNo'
}
export const NO_FILTERS: WoFilters = { text: {}, contact: {}, flags: {}, status: [], departments: [], services: [], approved: '', paid: 'all' }

const total = (wo: MockWo) => wo.services.reduce((sum, s) => sum + s.price * s.qty, 0)
const has = (value: string, search?: string) => !search?.trim() || value.toLowerCase().includes(search.trim().toLowerCase())
const same = (value: string, search?: string) => !search?.trim() || value.toLowerCase() === search.trim().toLowerCase()

/** El filtrado de la maqueta, sobre los datos fijos: alcanza para ver los chips y la lista moverse. */
export function applyFilters(rows: MockWo[], f: WoFilters, dealers: string[], range: { from?: string; to?: string }): MockWo[] {
  // Como hoy: buscar por VIN o por WO # deja de lado las fechas.
  const byDate = range.from && range.to && !f.text.vin?.trim() && !f.text.wo?.trim()
  const ymd = (us: string) => `${us.slice(6)}-${us.slice(0, 2)}-${us.slice(3, 5)}`
  const departments = DEPARTMENTS.filter((d) => f.departments.includes(d.id))
  const contact = (key: ContactKey) => CONTACTS.find((c) => c.id === f.contact[key])?.label
  return rows.filter(
    (wo) =>
      dealers.includes(wo.dealerId) &&
      Boolean(wo.deleted) === Boolean(f.flags.deleted) &&
      (!byDate || (ymd(wo.date) >= range.from! && ymd(wo.date) <= range.to!)) &&
      has(wo.vin, f.text.vin) &&
      has(wo.stock, f.text.stock) &&
      has(wo.wo, f.text.wo) &&
      same(wo.ro, f.text.ro) &&
      same(wo.po, f.text.po) &&
      same(wo.tag, f.text.tag) &&
      (!f.text.price?.trim() || total(wo) === Number(f.text.price)) &&
      (!f.contact.salesperson || wo.sp === contact('salesperson')) &&
      (!f.contact.advisor || wo.sa === contact('advisor')) &&
      (!f.contact.technician || wo.tech === contact('technician')) &&
      (f.status.length === 0 || WO_STATUSES.some((s) => f.status.includes(s.id) && s.key === wo.status)) &&
      (departments.length === 0 || departments.some((d) => d.label === wo.department && d.sublabel === dealerName(wo.dealerId))) &&
      (f.services.length === 0 || wo.services.some((s) => f.services.includes(s.id) !== Boolean(f.flags.servicesOut))) &&
      (!f.approved ||
        (f.approved === 'approvedYes' && ['yes', 'pending', 'inspected'].includes(wo.approved)) ||
        (f.approved === 'approvedNo' && wo.approved === 'no') ||
        (f.approved === 'inspectedYes' && wo.approved === 'inspected') ||
        (f.approved === 'inspectedNo' && wo.approved === 'pending')) &&
      (f.paid === 'all' || Boolean(wo.paid) === (f.paid === 'paidYes')) &&
      (!f.flags.withoutPhoto || wo.attachments === 0) &&
      (!f.flags.byCompleted || wo.status === 'completed') &&
      (!f.flags.withoutPo || !wo.po) &&
      (!f.flags.withoutRo || !wo.ro) &&
      (!f.flags.withoutStock || !wo.stock) &&
      (!f.flags.surveyResponse || Boolean(wo.survey)) &&
      (!f.flags.ownWo || wo.createdBy === 'Marisol Quintana') &&
      !f.flags.surveyIgnored &&
      !f.flags.surveyText,
  )
}

type Option = { id: number; label: string }

export function WoFiltersPanel({ value, onChange }: { value: WoFilters; onChange: (next: WoFilters) => void }) {
  const { t } = useTranslation()
  const label = (key: string) => t(`workOrders.filters.${key}`)
  const set = (patch: Partial<WoFilters>) => onChange({ ...value, ...patch })
  const [terms, setTerms] = React.useState<Record<string, string>>({})
  const [lookups, setLookups] = React.useState<Record<string, boolean>>({})
  const search = (key: string) => (term: string) => setTerms((prev) => ({ ...prev, [key]: term }))
  const matching = <T extends Option>(items: T[], key: string) => items.filter((o) => has(o.label, terms[key]))
  const statuses = WO_STATUSES.map((s) => ({ id: s.id, label: t(`workOrders.status.${s.key}`) }))

  const listChips = (key: 'status' | 'departments' | 'services', options: Option[]): FilterPanelChip[] =>
    value[key].map((id) => ({
      key: `${key}-${id}`,
      label: `${label(key)}: ${options.find((o) => o.id === id)?.label ?? id}`,
      onRemove: () => set({ [key]: value[key].filter((x) => x !== id) }),
    }))
  const chips: FilterPanelChip[] = [
    ...TEXT_KEYS.filter((k) => value.text[k]?.trim()).map((k) => ({
      key: k,
      label: `${label(k)}: ${value.text[k]}`,
      onRemove: () => set({ text: { ...value.text, [k]: '' } }),
    })),
    ...listChips('status', statuses),
    ...listChips('departments', DEPARTMENTS),
    ...listChips('services', SERVICES),
    ...CONTACT_KEYS.filter((k) => value.contact[k]).map((k) => ({
      key: k,
      label: `${label(k)}: ${CONTACTS.find((c) => c.id === value.contact[k])?.label}`,
      onRemove: () => set({ contact: { ...value.contact, [k]: undefined } }),
    })),
    ...(value.approved ? [{ key: 'approved', label: label(value.approved), onRemove: () => set({ approved: '' }) }] : []),
    ...(value.paid !== 'all' ? [{ key: 'paid', label: label(value.paid), onRemove: () => set({ paid: 'all' }) }] : []),
    ...FLAG_KEYS.filter((k) => value.flags[k]).map((k) => ({
      key: k,
      label: label(k),
      onRemove: () => set({ flags: { ...value.flags, [k]: false } }),
    })),
  ]

  const textField = (key: TextKey) => (
    <div key={key} className="min-w-0 space-y-1">
      <Label htmlFor={`wo-filter-${key}`} className={FILTER_FIELD_LABEL}>{label(key)}</Label>
      <SearchInput
        id={`wo-filter-${key}`}
        value={value.text[key] ?? ''}
        onValueChange={(next) => set({ text: { ...value.text, [key]: next } })}
        inputMode={key === 'price' ? 'decimal' : undefined}
        iconClassName="left-2.5 h-3.5 w-3.5"
        inputClassName="h-8 pl-8 text-xs"
      />
    </div>
  )
  const multiField = (key: 'status' | 'departments' | 'services', options: Option[]) => (
    <div className="min-w-0 space-y-1">
      <Label className={FILTER_FIELD_LABEL}>{label(key)}</Label>
      <LookupMultiSelect
        options={matching(options, key)}
        value={value[key]}
        onChange={(next) => set({ [key]: next })}
        onSearchChange={search(key)}
        placeholder={label('all')}
      />
    </div>
  )
  const switchRow = (key: string, checked: boolean, onCheckedChange: (next: boolean) => void) => (
    <div key={key} className="flex items-center gap-3">
      <Switch id={`wo-filter-${key}`} checked={checked} onCheckedChange={onCheckedChange} />
      <Label htmlFor={`wo-filter-${key}`} className="text-sm">{label(key)}</Label>
    </div>
  )

  return (
    <FilterPanel dense storageKey="work-orders-mock-filters-open" chips={chips} onClearAll={() => onChange(NO_FILTERS)}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-7">
          {textField('vin')}
          {textField('stock')}
          {textField('wo')}
          {multiField('status', statuses)}
          {multiField('departments', DEPARTMENTS)}
          {multiField('services', SERVICES)}
          {CONTACT_KEYS.map((key) => (
            <div key={key} className="min-w-0 space-y-1">
              <Label className={FILTER_FIELD_LABEL}>{label(key)}</Label>
              <SearchableCombobox<Option>
                value={CONTACTS.find((c) => c.id === value.contact[key]) ?? null}
                // Como hoy: Salesperson va solo; Service Advisor y Technician se pueden combinar.
                onChange={(next) =>
                  set({
                    contact:
                      key === 'salesperson' ? { salesperson: next?.id } : { ...value.contact, salesperson: undefined, [key]: next?.id },
                  })
                }
                searchTerm={terms[key] ?? ''}
                onSearchTermChange={search(key)}
                items={matching(CONTACTS, key)}
                getItemKey={(o) => o.id}
                getItemLabel={(o) => o.label}
                placeholder={label('all')}
                searchPlaceholder={label(key)}
                showFooterHint={false}
                compact
              />
            </div>
          ))}
          {(['price', 'ro', 'po', 'tag'] as const).map(textField)}
          <div className="min-w-0 space-y-1">
            <Label htmlFor="wo-filter-approved" className={FILTER_FIELD_LABEL}>{label('approved')}</Label>
            <Select value={value.approved || 'all'} onValueChange={(v) => set({ approved: v === 'all' ? '' : (v as WoFilters['approved']) })}>
              <SelectTrigger id="wo-filter-approved" className="h-8 w-full text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{label('all')}</SelectItem>
                {APPROVED_KEYS.map((k) => (
                  <SelectItem key={k} value={k}>{label(k)}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
        <div className="flex items-center gap-2 border-t border-border/60 pt-3">
          <span className={FILTER_FIELD_LABEL}>{label('paid')}</span>
          <SegmentedControl<WoFilters['paid']>
            value={value.paid}
            onValueChange={(paid) => set({ paid })}
            options={(['all', 'paidYes', 'paidNo'] as const).map((k) => ({ value: k, label: label(k) }))}
            aria-label={label('paid')}
          />
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-7">
          {FLAG_KEYS.map((k) => switchRow(k, Boolean(value.flags[k]), (next) => set({ flags: { ...value.flags, [k]: next } })))}
          {LOOKUP_KEYS.map((k) => switchRow(k, Boolean(lookups[k]), (next) => setLookups((prev) => ({ ...prev, [k]: next }))))}
        </div>
      </div>
    </FilterPanel>
  )
}
