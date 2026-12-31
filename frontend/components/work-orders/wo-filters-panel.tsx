'use client'

import * as React from 'react'

import { FILTER_FIELD_LABEL, FilterPanel, type FilterPanelChip } from '@/components/shared/filter-panel'
import { LookupMultiSelect, type LookupOption } from '@/components/shared/lookup-multi-select'
import { SearchableCombobox } from '@/components/shared/searchable-combobox'
import { SearchInput } from '@/components/shared/search-input'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useWorkOrderContactLookup, useWorkOrderDepartmentLookup, useWorkOrderServiceLookup } from '@/hooks/use-work-orders'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fetchWorkOrderServices, WO_LIST_STATUS_IDS, WO_LOOKUP_MAX_ROWS } from '@/lib/srs-work-orders-api'
import type { WoLookupNames } from '@/lib/work-orders/wo-filters-memory'
import {
  WO_CONTACT_KEYS,
  WO_FLAG_KEYS,
  WO_HAS_KEYS,
  WO_PRICE_TYPING_RE,
  WO_TEXT_KEYS,
  WO_TEXT_MAX,
  changeWoDepartments,
  departmentsChangeNeedsServices,
  setWoContact,
  setWoFlag,
  setWoHas,
  setWoTexts,
  type WoApprovedFilter,
  type WoContactChoice,
  type WoContactKey,
  type WoFiltersState,
  type WoFlagKey,
  type WoHasFilter,
  type WoPaidFilter,
  type WoScreenFilters,
  type WoTextKey,
} from '@/lib/work-orders/wo-filters-state'
import { woStatusKey } from '@/lib/work-orders/wo-format'
import type { WoFilterVisibility } from '@/lib/work-orders/wo-view'

const SURVEY_FLAGS: readonly WoFlagKey[] = ['survey', 'surveyResponse', 'surveyIgnored', 'surveyText']
const APPROVED_KEYS = ['approvedYes', 'approvedNo', 'inspectedYes', 'inspectedNo'] as const
const PAID_KEYS = ['all', 'paidYes', 'paidNo'] as const
const HAS_VALUES = ['all', 'with', 'without'] as const

/** Un buscador de SP/SA/Tech: pide sus opciones recién cuando se lo toca (son tres, y el panel puede estar abierto). */
function ContactField({
  type,
  label,
  placeholder,
  value,
  dealerIds,
  disabled,
  onChange,
}: {
  type: WoContactKey
  label: string
  placeholder: string
  value: WoContactChoice | null
  dealerIds: number[]
  disabled: boolean
  onChange: (next: WoContactChoice | null) => void
}) {
  const [term, setTerm] = React.useState('')
  const [touched, setTouched] = React.useState(false)
  const query = useWorkOrderContactLookup(dealerIds, type, term, touched && !disabled)
  const items = React.useMemo<WoContactChoice[]>(() => (query.data?.results ?? []).map((o) => ({ id: o.id, label: o.label })), [query.data])
  return (
    <div className="min-w-0 space-y-1" data-testid={`wo-filter-${type}`} onPointerDownCapture={() => setTouched(true)} onFocusCapture={() => setTouched(true)}>
      <Label className={FILTER_FIELD_LABEL}>{label}</Label>
      <SearchableCombobox<WoContactChoice>
        value={value}
        onChange={onChange}
        searchTerm={term}
        onSearchTermChange={setTerm}
        items={items}
        serverSideSearch
        isLoading={query.isFetching}
        getItemKey={(o) => o.id}
        getItemLabel={(o) => o.label}
        placeholder={placeholder}
        searchPlaceholder={label}
        showFooterHint={false}
        disabled={disabled}
        compact
      />
    </div>
  )
}

/**
 * El panel de filtros de Work Orders (plans/plan-wo-v0-e1-lista, T7), sacado de la maqueta aprobada, con el `FilterPanel`
 * común y sus chips. Las reglas (qué limpia Reset, SP/SA/Tech, departamentos y servicios) viven en
 * `lib/work-orders/wo-filters-state.ts`; acá solo se dibuja.
 *
 * - **Los textos se aplican con Enter** (o al salir del campo); la X de cada buscador lo borra y aplica en el acto.
 * - Stock #, Status, SP/SA/Tech, Price, RO#, PO# y TAG# se ofrecen solo si su columna se ve (`visible`); los de
 *   encuesta, con su permiso.
 * - Con la lista filtrada por un auto (clic en el VIN) el panel queda quieto: el chip «VIN …» y su X vuelven a lo de
 *   antes.
 */
export function WoFiltersPanel({
  screen,
  onFilters,
  onReset,
  onClearCar,
  dealerIds,
  visible,
  names,
  onNames,
}: {
  screen: WoScreenFilters
  /** Cambia los filtros a partir de los que haya en ese momento (algunos cambios esperan un pedido). */
  onFilters: (change: (prev: WoFiltersState) => WoFiltersState) => void
  /** «Clear all»: el Reset de la pantalla (también vacía el rango de la barra y quita el chip del VIN). */
  onReset: () => void
  /** La X del chip del VIN. */
  onClearCar: () => void
  dealerIds: number[]
  visible: WoFilterVisibility
  names: WoLookupNames
  onNames: (found: WoLookupNames) => void
}) {
  const { t } = useTranslation()
  const f = screen.filters
  const label = (key: string) => t(`workOrders.filters.${key}`)
  const disabled = dealerIds.length === 0 || screen.car !== null

  // ---- Textos: lo escrito queda en borrador hasta Enter (o salir del campo). El borrador vale mientras los textos
  // aplicados sean los mismos: si cambian desde afuera (un chip, Reset, la X del VIN), se descarta.
  const [edits, setEdits] = React.useState<{ base: WoFiltersState['text']; values: Partial<Record<WoTextKey, string>> }>({
    base: f.text,
    values: {},
  })
  const drafts = edits.base === f.text ? edits.values : {}
  const draftOf = (key: WoTextKey) => drafts[key] ?? f.text[key]
  const commit = (override: Partial<Record<WoTextKey, string>> = {}) => {
    const values = { ...drafts, ...override }
    const next = setWoTexts(f, values)
    if (WO_TEXT_KEYS.every((key) => next.text[key] === f.text[key])) {
      // Nada que aplicar (p. ej. solo espacios): el campo vuelve a mostrar lo aplicado.
      if (Object.keys(drafts).length > 0) setEdits({ base: f.text, values: {} })
      return
    }
    onFilters((prev) => setWoTexts(prev, values))
  }
  const type = (key: WoTextKey, next: string) => {
    if (key === 'price' && !WO_PRICE_TYPING_RE.test(next)) return
    const value = next.slice(0, WO_TEXT_MAX[key])
    // Vacío (la X del buscador, o borrar todo): se aplica en el acto, con lo demás que haya escrito.
    if (value === '') commit({ [key]: '' })
    else setEdits({ base: f.text, values: { ...drafts, [key]: value } })
  }

  // ---- Combos: los pedidos salen al abrir cada uno.
  const [deptTerm, setDeptTerm] = React.useState('')
  const [svcTerm, setSvcTerm] = React.useState('')
  const [statusTerm, setStatusTerm] = React.useState('')
  const [deptOpen, setDeptOpen] = React.useState(false)
  const [svcOpen, setSvcOpen] = React.useState(false)
  // «Show deleted …» no filtran la lista: cambian lo que ofrecen los combos. No llevan chip ni se recuerdan.
  const [showDeleted, setShowDeleted] = React.useState({ departments: false, services: false })
  const deptQuery = useWorkOrderDepartmentLookup(dealerIds, deptTerm, showDeleted.departments, deptOpen && !disabled)
  const svcQuery = useWorkOrderServiceLookup(dealerIds, f.departments, svcTerm, showDeleted.services, svcOpen && !disabled)
  const deptItems: LookupOption[] = deptQuery.data?.results ?? []
  const svcItems: LookupOption[] = svcQuery.data?.results ?? []

  // Los nombres de lo elegido, para los chips, aunque la búsqueda actual ya no lo traiga: se guardan al elegir.
  const remember = (prefix: 'd' | 's', ids: number[], items: LookupOption[]) => {
    const found = items.filter((o) => ids.includes(o.id))
    if (found.length) onNames(Object.fromEntries(found.map((o) => [`${prefix}${o.id}`, o.sublabel ? `${o.label} (${o.sublabel})` : o.label])))
  }
  const nameOf = (prefix: 'd' | 's', id: number) => names[`${prefix}${id}`] ?? `#${id}`

  /** Al sacar un departamento se sacan sus servicios (L-027): se pregunta cuáles son de los que quedan. */
  const changeDepartments = async (next: number[]) => {
    remember('d', next, deptItems)
    let servicesOfNext: number[] | null = null
    if (departmentsChangeNeedsServices(f, next)) {
      try {
        const res = await fetchWorkOrderServices({ dealerIds, departmentIds: next, showDeleted: true, limit: WO_LOOKUP_MAX_ROWS })
        servicesOfNext = res.results.map((o) => o.id)
      } catch {
        servicesOfNext = null
      }
    }
    onFilters((prev) => changeWoDepartments(prev, next, servicesOfNext))
  }

  const statusOptions: LookupOption[] = WO_LIST_STATUS_IDS.map((id) => ({ id, label: t(`workOrders.status.${woStatusKey(id) ?? 'inTransit'}`) }))
  const statusItems = statusOptions.filter((o) => o.label.toLowerCase().includes(statusTerm.trim().toLowerCase()))

  const textShown: Record<WoTextKey, boolean> = {
    vin: true,
    stock: visible.stock,
    wo: true,
    price: visible.price,
    ro: visible.ro,
    po: visible.po,
    tag: visible.tag,
  }
  const flagKeys = WO_FLAG_KEYS.filter((key) => visible.surveys || !SURVEY_FLAGS.includes(key))
  const approvedKeys = APPROVED_KEYS.filter((key) => visible.inspection || !key.startsWith('inspected'))
  const approved: WoApprovedFilter = approvedKeys.includes(f.approved as (typeof APPROVED_KEYS)[number]) ? f.approved : ''
  const setApproved = (next: WoApprovedFilter) => onFilters((prev) => ({ ...prev, approved: next }))

  const chips: FilterPanelChip[] = screen.car
    ? [
        {
          key: 'car',
          label: t('workOrders.vinChip', { vin: screen.car.vin }),
          removeLabel: t('workOrders.vinChipClear'),
          onRemove: onClearCar,
        },
      ]
    : [
        ...WO_TEXT_KEYS.filter((key) => textShown[key] && f.text[key].trim()).map((key) => ({
          key,
          label: `${label(key)}: ${f.text[key].trim()}`,
          onRemove: () => commit({ [key]: '' }),
        })),
        ...(visible.status
          ? f.status.map((id) => ({
              key: `status-${id}`,
              label: `${label('status')}: ${statusOptions.find((o) => o.id === id)?.label ?? id}`,
              onRemove: () => onFilters((prev) => ({ ...prev, status: prev.status.filter((x) => x !== id) })),
            }))
          : []),
        ...f.departments.map((id) => ({
          key: `departments-${id}`,
          label: `${label('departments')}: ${nameOf('d', id)}`,
          onRemove: () => void changeDepartments(f.departments.filter((x) => x !== id)),
        })),
        ...f.services.map((id) => ({
          key: `services-${id}`,
          label: `${label('services')}: ${nameOf('s', id)}`,
          onRemove: () => onFilters((prev) => ({ ...prev, services: prev.services.filter((x) => x !== id) })),
        })),
        ...(visible.contacts
          ? WO_CONTACT_KEYS.filter((key) => f.contact[key]).map((key) => ({
              key,
              label: `${label(key)}: ${f.contact[key]?.label ?? ''}`,
              onRemove: () => onFilters((prev) => setWoContact(prev, key, null)),
            }))
          : []),
        ...(approved ? [{ key: 'approved', label: label(approved), onRemove: () => setApproved('') }] : []),
        ...(f.paid !== 'all' ? [{ key: 'paid', label: label(f.paid), onRemove: () => onFilters((prev) => ({ ...prev, paid: 'all' as WoPaidFilter })) }] : []),
        ...WO_HAS_KEYS.filter((key) => f.has[key] !== 'all').map((key) => ({
          key,
          label: label(`${key}${f.has[key] === 'with' ? 'With' : 'Without'}`),
          onRemove: () => onFilters((prev) => setWoHas(prev, key, 'all')),
        })),
        ...flagKeys
          .filter((key) => f.flags[key])
          .map((key) => ({ key, label: label(key), onRemove: () => onFilters((prev) => setWoFlag(prev, key, false)) })),
      ]

  const textField = (key: WoTextKey) =>
    textShown[key] ? (
      <div key={key} className="min-w-0 space-y-1">
        <Label htmlFor={`wo-filter-${key}`} className={FILTER_FIELD_LABEL}>
          {label(key)}
        </Label>
        <SearchInput
          id={`wo-filter-${key}`}
          value={draftOf(key)}
          onValueChange={(next) => type(key, next)}
          // Enter aplica lo escrito (regla «Enter envía el formulario»); salir del campo, también.
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              commit()
            }
          }}
          onBlur={() => commit()}
          inputMode={key === 'price' ? 'decimal' : undefined}
          maxLength={WO_TEXT_MAX[key]}
          enterKeyHint="search"
          iconClassName="left-2.5 h-3.5 w-3.5"
          inputClassName="h-8 pl-8 text-xs"
          disabled={disabled}
        />
      </div>
    ) : null

  const switchRow = (key: string, checked: boolean, onCheckedChange: (next: boolean) => void) => (
    <div key={key} className="flex items-center gap-3">
      <Switch id={`wo-filter-${key}`} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
      <Label htmlFor={`wo-filter-${key}`} className="text-sm">
        {label(key)}
      </Label>
    </div>
  )

  return (
    <FilterPanel dense storageKey="work-orders-filters-open" chips={chips} onClearAll={onReset}>
      <div className="flex flex-col gap-3">
        <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-7">
          {textField('vin')}
          {textField('stock')}
          {textField('wo')}
          {visible.status ? (
            <div className="min-w-0 space-y-1" data-testid="wo-filter-status">
              <Label className={FILTER_FIELD_LABEL}>{label('status')}</Label>
              <LookupMultiSelect
                options={statusItems}
                value={f.status}
                onChange={(status) => onFilters((prev) => ({ ...prev, status }))}
                onSearchChange={setStatusTerm}
                placeholder={label('all')}
                disabled={disabled}
              />
            </div>
          ) : null}
          <div className="min-w-0 space-y-1" data-testid="wo-filter-departments">
            <Label className={FILTER_FIELD_LABEL}>{label('departments')}</Label>
            <LookupMultiSelect
              options={deptItems}
              truncated={deptQuery.data?.truncated}
              value={f.departments}
              onChange={(departments) => void changeDepartments(departments)}
              onSearchChange={setDeptTerm}
              onOpenChange={setDeptOpen}
              loading={deptQuery.isFetching}
              placeholder={label('all')}
              disabled={disabled}
            />
          </div>
          <div className="min-w-0 space-y-1" data-testid="wo-filter-services">
            <Label className={FILTER_FIELD_LABEL}>{label('services')}</Label>
            <LookupMultiSelect
              options={svcItems}
              truncated={svcQuery.data?.truncated}
              value={f.services}
              onChange={(services) => {
                remember('s', services, svcItems)
                onFilters((prev) => ({ ...prev, services }))
              }}
              onSearchChange={setSvcTerm}
              onOpenChange={setSvcOpen}
              loading={svcQuery.isFetching}
              placeholder={label('all')}
              disabled={disabled}
            />
          </div>
          {visible.contacts
            ? WO_CONTACT_KEYS.map((key) => (
                <ContactField
                  key={key}
                  type={key}
                  label={label(key)}
                  placeholder={label('all')}
                  value={f.contact[key]}
                  dealerIds={dealerIds}
                  disabled={disabled}
                  // Como hoy: Salesperson va solo; Service Advisor y Technician se pueden combinar.
                  onChange={(next) => onFilters((prev) => setWoContact(prev, key, next))}
                />
              ))
            : null}
          {(['price', 'ro', 'po', 'tag'] as const).map(textField)}
          <div className="min-w-0 space-y-1">
            <Label htmlFor="wo-filter-approved" className={FILTER_FIELD_LABEL}>
              {label('approved')}
            </Label>
            {visible.inspection ? (
              // Una sola opción entre cuatro (L-031): con las dos de inspección, un combo.
              <Select value={approved || 'all'} onValueChange={(v) => setApproved(v === 'all' ? '' : (v as WoApprovedFilter))} disabled={disabled}>
                <SelectTrigger id="wo-filter-approved" className="h-8 w-full text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{label('all')}</SelectItem>
                  {approvedKeys.map((key) => (
                    <SelectItem key={key} value={key}>
                      {label(key)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              // Sin inspección final quedan tres valores: el interruptor de tres, nunca un combo.
              <SegmentedControl<'all' | 'approvedYes' | 'approvedNo'>
                value={approved === 'approvedYes' || approved === 'approvedNo' ? approved : 'all'}
                onValueChange={(v) => {
                  if (!disabled) setApproved(v === 'all' ? '' : v)
                }}
                options={(['all', 'approvedYes', 'approvedNo'] as const).map((key) => ({ value: key, label: label(key) }))}
                aria-label={label('approved')}
                data-testid="wo-filter-approved"
              />
            )}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 border-t border-border/60 pt-3">
          <div className="flex items-center gap-2">
            <span className={FILTER_FIELD_LABEL}>{label('paid')}</span>
            <SegmentedControl<WoPaidFilter>
              value={f.paid}
              onValueChange={(paid) => {
                if (!disabled) onFilters((prev) => ({ ...prev, paid }))
              }}
              options={PAID_KEYS.map((key) => ({ value: key, label: label(key) }))}
              aria-label={label('paid')}
              data-testid="wo-filter-paid"
            />
          </div>
          {WO_HAS_KEYS.map((key) => (
            <div key={key} className="flex items-center gap-2">
              <span className={FILTER_FIELD_LABEL}>{label(key)}</span>
              <SegmentedControl<WoHasFilter>
                value={f.has[key]}
                onValueChange={(value) => {
                  if (!disabled) onFilters((prev) => setWoHas(prev, key, value))
                }}
                options={HAS_VALUES.map((value) => ({ value, label: label(value) }))}
                aria-label={label(key)}
                data-testid={`wo-filter-${key}`}
              />
            </div>
          ))}
        </div>
        <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-5 2xl:grid-cols-7">
          {flagKeys.map((key) => switchRow(key, f.flags[key], (next) => onFilters((prev) => setWoFlag(prev, key, next))))}
          {switchRow('showDeletedDepartments', showDeleted.departments, (departments) => setShowDeleted((prev) => ({ ...prev, departments })))}
          {switchRow('showDeletedServices', showDeleted.services, (services) => setShowDeleted((prev) => ({ ...prev, services })))}
        </div>
      </div>
    </FilterPanel>
  )
}
