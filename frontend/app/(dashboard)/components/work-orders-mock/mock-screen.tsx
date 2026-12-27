'use client'

import * as React from 'react'
import type { RowSelectionState } from '@tanstack/react-table'
import { AlertTriangle, BellRing, ClipboardList, CopyX, FilePlus2, Repeat, Store, UserPlus } from 'lucide-react'

import { PageHeading } from '@/components/layout/page-heading'
import { PanelTabTrigger, PanelTabsList } from '@/components/shared/panel-tabs'
import { ReportRulesNotice } from '@/components/shared/report-rules-notice'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { SUMMARY_GRID_CLASS, StatCell } from '@/components/shared/stat-cell'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsContent } from '@/components/ui/tabs'
import { useFilters } from '@/lib/filter-context'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { woUsDate } from '@/lib/billing/wo-to-be-billed-format'
import { formatDateParam } from '@/lib/ttk/map-header-filters'

import { DuplicatedTab, VendorsTab } from './other-tabs'
import { DEALERS, HEADER_SAMPLE, WORK_ORDERS } from './sample-data'
import { NoticeDialog, WoDialogs, type WoDialog } from './wo-dialogs'
import { NO_FILTERS, WoFiltersPanel, applyFilters } from './wo-filters'
import { WoTable, woTotal } from './wo-table'

const REMINDERS = [
  { id: 1, car: '', wo: '', date: '', service: 'Lot Wash' },
  { id: 2, car: '', wo: '', date: '', service: 'Showroom Dusting' },
]
const REPETITIONS = [
  { id: 1, car: '2025 Honda Accord · 1HGCY2F57RA091346', wo: 'BFM10212', date: '11/27/2026', service: 'Interior Shampoo' },
  { id: 2, car: '2025 BMW 330i · WBA53FJ07RCP48312', wo: 'CRC02101', date: '11/26/2026', service: 'Full Detail' },
]
const VIN_LENGTHS = [8, 17]

/**
 * Maqueta de Work Orders (plans/plan-wo-v0-e0-preparacion, T3): las piezas reales con datos fijos, para aprobar dónde va
 * cada cosa y cada texto. Existe solo en desarrollo (`DEV_ONLY_HREFS`), no pide ni guarda nada. La barra es la de Work
 * Orders de verdad, con los dealers y distritos de ejemplo.
 */
export function WorkOrdersMock() {
  const { t } = useTranslation()
  const {
    filtersHydrated, selectedDealers, setSelectedDealers, setHeaderSample, enterWorkOrders, leaveWorkOrders, workOrdersDateRange,
  } = useFilters()
  const [view, setView] = React.useState<'provider' | 'dealer' | 'withoutCreate'>('provider')
  const side = view === 'dealer' ? 'dealer' : 'provider'
  const [filters, setFilters] = React.useState(NO_FILTERS)
  const [selection, setSelection] = React.useState<RowSelectionState>({})
  const [dialog, setDialog] = React.useState<WoDialog>(null)
  const [notice, setNotice] = React.useState<'reminders' | 'repetitions' | null>(null)
  const [onlyAdded, setOnlyAdded] = React.useState(false)
  const [entry, setEntry] = React.useState({ vin: '', stock: '' })
  const [entryError, setEntryError] = React.useState<string | null>(null)
  const vinRef = React.useRef<HTMLInputElement>(null)

  // Los dealers elegidos son los de todas las pantallas: acá se cambian por los de ejemplo y al salir vuelven los reales.
  const chosenDealers = React.useRef(selectedDealers)
  React.useEffect(() => {
    chosenDealers.current = selectedDealers
  }, [selectedDealers])
  React.useEffect(() => {
    if (!filtersHydrated) return
    const realDealers = chosenDealers.current.filter((id) => !DEALERS.some((d) => d.id === id))
    setHeaderSample(HEADER_SAMPLE)
    setSelectedDealers(DEALERS.map((d) => d.id))
    enterWorkOrders()
    return () => {
      leaveWorkOrders()
      setHeaderSample(null)
      setSelectedDealers(realDealers)
    }
  }, [filtersHydrated, setHeaderSample, setSelectedDealers, enterWorkOrders, leaveWorkOrders])

  const from = formatDateParam(workOrdersDateRange?.from)
  const to = formatDateParam(workOrdersDateRange?.to)
  const rows = React.useMemo(
    () =>
      applyFilters(WORK_ORDERS, filters, selectedDealers, { from, to }).filter((w) => !onlyAdded || w.services.some((s) => s.addedBy)),
    [filters, selectedDealers, onlyAdded, from, to],
  )
  const requiredEmpty = rows.filter((w) => (w.roRequired && !w.ro) || (w.poRequired && !w.po)).length
  const added = WORK_ORDERS.filter((w) => w.services.some((s) => s.addedBy)).length

  const newWo = (e: React.FormEvent) => {
    e.preventDefault()
    const vin = entry.vin.trim()
    if (!entry.stock.trim() && !VIN_LENGTHS.includes(vin.length)) {
      setEntryError(t('workOrders.newWo.invalid'))
      vinRef.current?.focus()
      return
    }
    const found = WORK_ORDERS.find((w) => w.vin === vin || (entry.stock.trim() && w.stock === entry.stock.trim()))
    setDialog({ kind: 'form', wo: null, car: found ?? { ...WORK_ORDERS[1], vin: vin || WORK_ORDERS[1].vin } })
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      {/* Solo de la maqueta: quién la mira. En la pantalla lo deciden la empresa de la sesión y los permisos. */}
      <SegmentedControl
        value={view}
        onValueChange={setView}
        options={[
          { value: 'provider', label: 'Maqueta: proveedor' },
          { value: 'dealer', label: 'Dealer' },
          { value: 'withoutCreate', label: 'Sin Create WO' },
        ] as const}
        aria-label="Maqueta"
      />
      <PageHeading
        title={t('workOrders.title')}
        subtitle={from && to ? <span className="tabular-nums">{`${woUsDate(from)} – ${woUsDate(to)}`}</span> : t('workOrders.subtitleDefault')}
        icon={<ClipboardList />}
        variant="info"
        titleAside={<ReportRulesNotice screen="workOrders" />}
      />
      <Tabs defaultValue="list" className="gap-4">
        <PanelTabsList className={side === 'dealer' ? 'grid-cols-3' : 'grid-cols-2'}>
          <PanelTabTrigger value="list" icon={ClipboardList} label={t('workOrders.tabs.workOrders')} accent="sky" />
          <PanelTabTrigger value="duplicated" icon={CopyX} label={t('workOrders.tabs.duplicated')} accent="amber" />
          {side === 'dealer' ? <PanelTabTrigger value="vendors" icon={Store} label={t('workOrders.tabs.vendors')} accent="violet" /> : null}
        </PanelTabsList>

        <TabsContent value="list" className="flex min-w-0 flex-col gap-4">
          <form onSubmit={newWo} noValidate className="rounded-[14px] border border-border bg-card p-4 shadow-sm">
            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-0 flex-1 basis-56 space-y-1.5">
                <Label htmlFor="wo-new-vin">{t('workOrders.newWo.vin')}</Label>
                <Input
                  ref={vinRef}
                  id="wo-new-vin"
                  value={entry.vin}
                  maxLength={17}
                  aria-invalid={entryError ? true : undefined}
                  aria-describedby="wo-new-hint"
                  onChange={(e) => {
                    setEntry({ ...entry, vin: e.target.value.toUpperCase() })
                    setEntryError(null)
                  }}
                />
              </div>
              <div className="min-w-0 flex-1 basis-32 space-y-1.5">
                <Label htmlFor="wo-new-stock">{t('workOrders.newWo.stock')}</Label>
                <Input
                  id="wo-new-stock"
                  value={entry.stock}
                  onChange={(e) => {
                    setEntry({ ...entry, stock: e.target.value.toUpperCase() })
                    setEntryError(null)
                  }}
                />
              </div>
              <Button type="submit"><FilePlus2 />{t('workOrders.newWo.button')}</Button>
            </div>
            <p id="wo-new-hint" className={entryError ? 'mt-2 text-xs text-destructive' : 'mt-2 text-xs text-muted-foreground'}>
              {entryError ?? t('workOrders.newWo.hint')}
            </p>
          </form>

          {side === 'provider' ? (
            <div className="flex flex-col gap-2">
              {REMINDERS.slice(0, 1).map((r) => (
                <Alert key={r.id} variant="destructive">
                  <BellRing />
                  <AlertDescription className="flex flex-wrap items-center gap-2">
                    {t('workOrders.notices.reminder', { service: r.service })}
                    <Button type="button" variant="outline" size="sm" onClick={() => setNotice('reminders')}>{t('workOrders.notices.viewReminders', { n: REMINDERS.length })}</Button>
                  </AlertDescription>
                </Alert>
              ))}
              {requiredEmpty > 0 ? (
                <Alert>
                  <AlertTriangle />
                  <AlertDescription>{t('workOrders.notices.requiredEmpty', { n: requiredEmpty })}</AlertDescription>
                </Alert>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant={onlyAdded ? 'default' : 'outline'} size="sm" aria-pressed={onlyAdded} onClick={() => setOnlyAdded(!onlyAdded)}>
                  <UserPlus />
                  {t('workOrders.notices.servicesAdded', { n: added })}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setNotice('repetitions')}>
                  <Repeat />
                  {t('workOrders.notices.repetition', { n: REPETITIONS.length })}
                </Button>
              </div>
            </div>
          ) : null}

          <WoFiltersPanel value={filters} onChange={setFilters} />
          <div className={SUMMARY_GRID_CLASS}>
            <StatCell label={t('workOrders.summaryCount')} value={String(rows.length)} help={t('workOrders.summaryCountHelp')} />
            <StatCell
              label={t('workOrders.summaryTotal')}
              value={fmtMoney(rows.reduce((sum, w) => sum + woTotal(w), 0))}
              help={t('workOrders.summaryTotalHelp')}
              highlight="total"
            />
          </div>
          <WoTable
            rows={rows}
            dealersSelected={selectedDealers.length > 0}
            byCompleted={Boolean(filters.flags.byCompleted)}
            selection={selection}
            onSelectionChange={setSelection}
            open={setDialog}
          />
        </TabsContent>
        <TabsContent value="duplicated" className="flex min-w-0 flex-col gap-4">
          <DuplicatedTab dealers={selectedDealers} open={setDialog} />
        </TabsContent>
        {side === 'dealer' ? (
          <TabsContent value="vendors" className="min-w-0"><VendorsTab /></TabsContent>
        ) : null}
      </Tabs>

      <WoDialogs dialog={dialog} close={() => setDialog(null)} dealerSide={side === 'dealer'} canCreate={view !== 'withoutCreate'} />
      {notice ? (
        <NoticeDialog
          title={t(`workOrders.notices.${notice === 'reminders' ? 'remindersTitle' : 'repetitionTitle'}`)}
          rows={notice === 'reminders' ? REMINDERS : REPETITIONS}
          close={() => setNotice(null)}
        />
      ) : null}
    </div>
  )
}
