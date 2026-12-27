'use client'

import * as React from 'react'
import { ClipboardList, History, Paperclip, Pencil, Save, Trash2, Users, Wrench, X } from 'lucide-react'
import { toast } from 'sonner'

import { FormDialog, FormSection } from '@/components/layout/form-dialog'
import { AttachmentPicker } from '@/components/shared/attachment-picker'
import { OptionTile } from '@/components/shared/option-tile'
import { SearchableCombobox } from '@/components/shared/searchable-combobox'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { EmployeePhoto } from '@/components/ttk/employee-combobox'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog'
import { FieldMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { AttachmentRules } from '@/lib/attachments/attachments'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'
import { cn } from '@/lib/utils'

import {
  CONTACTS, DEALERS, DEPARTMENTS, EMPLOYEES, SERVICES, WORK_ORDERS, WO_STATUSES, dealerName, type MockService, type MockWo,
} from './sample-data'
import { EmployeesField, Field, SimpleTable, StatusLabel } from './ui'

const FORM_ID = 'work-order-mock-form'
/** Los valores de Work Orders se fijan en la etapa 5 (plans/plan-wo-v0-e0-preparacion, D8). */
const ATTACHMENTS: AttachmentRules = { kinds: ['image', 'pdf'], maxMb: 10, reduceImage: null }
/** Bloques y campos apretados: la WO entera entra en la pantalla. */
const SECTION = '[&>div:first-child]:px-3 [&>div:first-child]:py-1.5'
const FIELD = 'min-w-0 space-y-0.5'
const INPUT = 'h-8 px-2 text-sm'
/** Nombre, teléfono y mail; el salesperson y el advisor quedan alineados entre sí. */
const CONTACT_COLUMNS = 'md:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1.6fr)]'
/** Una fila de servicio: nombre, cantidad, precio, piecework, nota y botones. En celular se apila. */
const SERVICE_GRID =
  'grid grid-cols-3 items-center gap-2 md:grid-cols-[minmax(7rem,1.3fr)_4rem_5.5rem_5.5rem_minmax(6rem,1.5fr)_4.5rem]'

type Option = { id: number; label: string }

/** Un grupo de datos de la WO: su nombre a la izquierda y sus campos a la derecha, con una línea entre grupo y grupo. */
function DataGroup({ title, columns, children }: { title: string; /** Columnas en compu, según el largo de cada dato. */ columns: string; children: React.ReactNode }) {
  const id = React.useId()
  return (
    <div role="group" aria-labelledby={id} className="grid gap-x-4 gap-y-1 py-2 first:pt-0 last:pb-0 md:grid-cols-[5rem_minmax(0,1fr)] 2xl:grid-cols-[6.5rem_minmax(0,1fr)] md:items-center [@media(min-height:900px)]:py-4">
      <p id={id} className="text-xs font-semibold text-foreground">{title}</p>
      <div className={cn('grid grid-cols-2 items-start gap-x-2 gap-y-2 2xl:gap-x-3', columns)}>{children}</div>
    </div>
  )
}

function Combo({ id, value, onChange, items, placeholder }: { id: string; value: Option | null; onChange: (v: Option | null) => void; items: Option[]; placeholder: string }) {
  const [term, setTerm] = React.useState('')
  return (
    <div id={id} tabIndex={-1}>
      <SearchableCombobox<Option>
        value={value}
        onChange={onChange}
        searchTerm={term}
        onSearchTermChange={setTerm}
        items={items}
        getItemKey={(o) => o.id}
        getItemLabel={(o) => o.label}
        placeholder={placeholder}
        searchPlaceholder={placeholder}
        showFooterHint={false}
        compact
      />
    </div>
  )
}

/**
 * El formulario de la WO, a pantalla completa y repartido como en legacy: los datos a la izquierda, los servicios a la
 * derecha y el historial del auto abajo; en compu no hay que bajar para llegar a nada (si hay muchos servicios, scrollea
 * solo su lista). `dealerSide` = la forma del dealer. Sin «Create WO» se ve la ficha del auto con su historial.
 */
export function WoForm({
  wo,
  car,
  dealerSide,
  canCreate,
  close,
}: {
  wo: MockWo | null
  car: MockWo | null
  dealerSide: boolean
  canCreate: boolean
  close: () => void
}) {
  const { t } = useTranslation()
  const f = (key: string, params?: Record<string, string | number>) => t(`workOrders.form.${key}`, params)
  const col = (key: string) => t(`workOrders.columns.${key}`)
  const base = car ?? WORK_ORDERS[0]
  const dealerId = base.dealerId
  const editing = Boolean(wo) || canCreate
  const departments = DEPARTMENTS.filter((d) => d.sublabel === dealerName(dealerId))
  const [department, setDepartment] = React.useState<Option | null>(wo ? (departments.find((d) => d.label === wo.department) ?? null) : null)
  const [company, setCompany] = React.useState<'provider' | 'own'>('provider')
  const [services, setServices] = React.useState<MockService[]>(wo?.services ?? [])
  const [employees, setEmployees] = React.useState<number[]>(wo?.employees ?? [])
  const [status, setStatus] = React.useState(wo?.status ?? 'inTransit')
  const [when, setWhen] = React.useState<'spot' | 'promise'>(wo?.promise ? 'promise' : 'spot')
  const [editDate, setEditDate] = React.useState(false)
  const [files, setFiles] = React.useState<File[]>([])
  const [pieceworkOf, setPieceworkOf] = React.useState<number | null>(null)
  const [errors, setErrors] = React.useState<{ department?: string; services?: string }>({})
  const [duplicate, setDuplicate] = React.useState(false)
  const [contacts, setContacts] = React.useState<Record<string, Option | null>>({
    salesperson: CONTACTS.find((c) => c.label === wo?.sp) ?? null,
    advisor: CONTACTS.find((c) => c.label === wo?.sa) ?? null,
    technician: CONTACTS.find((c) => c.label === wo?.tech) ?? null,
  })
  const inHouse = dealerSide && company === 'own'
  const internal = !dealerSide || inHouse

  const patch = (id: number, next: Partial<MockService>) => setServices((prev) => prev.map((s) => (s.id === id ? { ...s, ...next } : s)))
  const add = (id: number) => {
    const found = SERVICES.find((s) => s.id === id)
    if (!found || services.some((s) => s.id === id)) return
    setServices([...services, { id, name: found.label, price: found.price, piecework: found.piecework, qty: 1, noteRequired: id === 4 }])
    setErrors((e) => ({ ...e, services: undefined }))
  }
  const remove = (id: number) => setServices((prev) => prev.filter((s) => s.id !== id))
  const saved = () => {
    toast.success(wo ? f('edited', { wo: wo.wo }) : f('created', { wo: 'BFM10483' }))
    close()
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    const next = {
      ...(department ? {} : { department: f('required') }),
      ...(services.length ? {} : { services: f('servicesRequired') }),
    }
    setErrors(next)
    const first = next.department ? 'wo-form-department' : next.services ? (dealerSide ? 'wo-form-services' : 'wo-form-add-service') : null
    if (first) {
      const el = document.getElementById(first)
      el?.scrollIntoView({ block: 'nearest' })
      ;(el?.querySelector<HTMLElement>('button') ?? el)?.focus()
      return
    }
    // El aviso de WO repetida sale solo en el alta y con el mismo servicio en el mismo auto.
    if (!wo && WORK_ORDERS.some((w) => w.vin === base.vin && w.services.some((s) => services.some((x) => x.id === s.id)))) setDuplicate(true)
    else saved()
  }

  const input = (key: string, label: string, value = '', type?: string, className?: string) => (
    <Field id={`wo-form-${key}`} label={label} className={cn(FIELD, className)}>
      <Input id={`wo-form-${key}`} name={key} type={type} defaultValue={value} className={INPUT} />
    </Field>
  )
  const contact = (key: 'salesperson' | 'advisor', label: string) => (
    <Field label={label} className={FIELD}>
      <Combo id={`wo-form-${key}`} value={contacts[key]} onChange={(next) => setContacts((c) => ({ ...c, [key]: next }))} items={CONTACTS} placeholder={f(key)} />
    </Field>
  )
  const noteInput = (s: MockService) => (
    <Input
      aria-label={f('comment', { service: s.name })}
      placeholder={s.noteRequired ? f('commentRequired') : f('note')}
      value={s.note ?? ''}
      onChange={(e) => patch(s.id, { note: e.target.value })}
      className={cn(INPUT, s.noteRequired && !s.note && 'placeholder:text-destructive')}
    />
  )
  const total = (key: 'price' | 'piecework') => services.reduce((sum, s) => sum + s[key] * (key === 'price' ? s.qty : 1), 0)

  const providerServices = (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className={cn(SERVICE_GRID, 'sticky top-0 z-10 hidden bg-card pb-1 text-[11px] font-medium text-muted-foreground md:grid')}>
          <span>{f('service')}</span>
          <span className="text-right">{f('qty')}</span>
          <span className="text-right">{f('price')}</span>
          <span className="text-right">{f('piecework')}</span>
          <span>{f('note')}</span>
        </div>
        <ul className="divide-y divide-border/60">
          {services.map((s) => (
            <li key={s.id} className="py-1">
              <div className={SERVICE_GRID}>
                <span className="col-span-3 text-sm font-medium md:col-span-1">{s.name}</span>
                {(['qty', 'price', 'piecework'] as const).map((key) => (
                  <div key={key} className="min-w-0">
                  <span className="text-[11px] text-muted-foreground md:hidden" aria-hidden="true">{f(key)}</span>
                  <Input
                    type="number"
                    aria-label={`${f(key)} ${s.name}`}
                    min={key === 'qty' ? 1 : 0}
                    step={key === 'qty' ? 1 : 0.01}
                    value={s[key]}
                    onChange={(e) => patch(s.id, { [key]: Number(e.target.value) })}
                    className={cn(INPUT, 'px-2 text-right tabular-nums')}
                  />
                  </div>
                ))}
                <div className="col-span-2 md:col-span-1">{noteInput(s)}</div>
                <div className="flex justify-end gap-1">
                  <Button type="button" variant="outline" size="icon" className="size-8" aria-label={f('pieceworkByEmployee')} aria-expanded={pieceworkOf === s.id} disabled={employees.length === 0} onClick={() => setPieceworkOf(pieceworkOf === s.id ? null : s.id)}><Users /></Button>
                  <Button type="button" variant="outline" size="icon" className="size-8 text-destructive" aria-label={f('removeService')} onClick={() => remove(s.id)}><Trash2 /></Button>
                </div>
              </div>
              {pieceworkOf === s.id ? (
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-1.5">
                  <span className="text-xs text-muted-foreground">{f('pieceworkByEmployee')}</span>
                  {EMPLOYEES.filter((e) => employees.includes(e.id)).map((e) => (
                    <span key={e.id} className="flex items-center gap-1.5 text-xs">
                      <EmployeePhoto employee={e} size="xs" />
                      {e.nombre}
                      <Input type="number" step={0.01} min={0} aria-label={`${f('piecework')} ${e.nombre}`} defaultValue={(s.piecework / employees.length).toFixed(2)} className="h-7 w-20 px-2 text-right text-xs tabular-nums" />
                    </span>
                  ))}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    </>
  )
  const dealerServices = (
    <ul className="grid min-h-0 flex-1 content-start gap-x-4 gap-y-1 overflow-y-auto sm:grid-cols-2">
      {SERVICES.map((s) => {
        const chosen = services.find((x) => x.id === s.id)
        return (
          <li key={s.id} className="flex min-h-9 items-center gap-2">
            <Checkbox id={`wo-check-${s.id}`} checked={Boolean(chosen)} onCheckedChange={(v) => (v ? add(s.id) : remove(s.id))} />
            <label htmlFor={`wo-check-${s.id}`} className="min-w-0 flex-1 cursor-pointer text-sm">
              {s.label} <span className="text-muted-foreground">({fmtMoney(s.price)})</span>
            </label>
            {chosen ? <div className="w-1/2">{noteInput(chosen)}</div> : null}
          </li>
        )
      })}
    </ul>
  )

  const history = (
    <FormSection title={f('history')} icon={History} className="max-h-36 overflow-y-auto p-0" sectionClassName={cn(SECTION, 'shrink-0')}>
      <SimpleTable<MockWo>
        tableId="work-orders-mock-car-history"
        flex="services"
        rows={WORK_ORDERS.filter((w) => w.vin === base.vin)}
        columns={[
          { id: 'wo', title: col('wo'), size: 95, cell: (w) => w.wo },
          { id: 'date', title: col('date'), size: 95, cell: (w) => w.date },
          { id: 'status', title: col('status'), size: 115, cell: (w) => <StatusLabel status={w.status} /> },
          { id: 'department', title: col('department'), size: 115, cell: (w) => w.department },
          { id: 'services', title: col('services'), size: 180, cell: (w) => w.services.map((s) => s.name).join(', ') },
          { id: 'price', title: col('price'), size: 90, numeric: true, cell: (w) => fmtMoney(w.services.reduce((n, s) => n + s.price * s.qty, 0)) },
          { id: 'ro', title: col('ro'), size: 80, cell: (w) => w.ro || '—' },
          { id: 'po', title: col('po'), size: 80, cell: (w) => w.po || '—' },
        ]}
      />
    </FormSection>
  )

  const title = wo ? f('editTitle', { wo: wo.wo, dealer: dealerName(dealerId) }) : editing ? f('createTitle', { dealer: dealerName(dealerId) }) : f('carTitle', { vin: base.vin })
  // El auto va en el encabezado, en un renglón: no gasta un bloque entero.
  const carLine = (
    <span className="flex flex-wrap items-center gap-x-4 gap-y-0.5 text-sm">
      {(
        [
          [col('vin'), base.vin], [col('stock'), base.stock], [f('year'), base.year], [f('make'), base.make], [f('model'), base.model], [f('color'), base.color],
        ] as const
      ).map(([label, value]) => (
        <span key={label}>
          {label}: <strong className="font-semibold text-foreground">{value}</strong>
        </span>
      ))}
      <Button type="button" variant="outline" size="sm" className="h-6 gap-1 px-2 text-xs"><Pencil className="size-3" />{f('editCar')}</Button>
    </span>
  )

  return (
    <>
      <FormDialog
        open
        onOpenChange={(open) => !open && close()}
        fullScreen={editing}
        title={title}
        description={carLine}
        bodyClassName={editing ? 'space-y-3 py-3 lg:flex lg:flex-col lg:gap-3 lg:space-y-0' : undefined}
        footer={
          <>
            {editing && services.length > 0 ? (
              <p className="mr-auto flex flex-wrap gap-x-6 text-sm font-semibold tabular-nums">
                <span>{f('total')}: {fmtMoney(total('price'))}</span>
                {dealerSide ? null : <span>{f('piecework')}: {fmtMoney(total('piecework'))}</span>}
              </p>
            ) : null}
            <Button type="button" variant="outline" onClick={close}><X />{t(editing ? 'common.cancel' : 'common.close')}</Button>
            {editing ? <Button type="submit" form={FORM_ID}><Save />{f('save')}</Button> : null}
          </>
        }
      >
        {editing ? (
          <form id={FORM_ID} onSubmit={submit} noValidate className="grid min-h-0 gap-3 lg:flex-1 lg:grid-cols-2">
            <FormSection title={f('data')} icon={ClipboardList} sectionClassName={cn(SECTION, 'lg:overflow-y-auto')} className="space-y-2 px-3 py-2">
              <div className="divide-y divide-border">
                <DataGroup title={f('groupGeneral')} columns={internal ? 'md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.1fr)_minmax(0,2fr)]' : 'md:grid-cols-2'}>
                  <Field id="wo-form-number" label={f('number')} className={FIELD}>
                    <Input id="wo-form-number" value={wo?.wo ?? ''} placeholder={f('numberAuto')} disabled readOnly className={INPUT} />
                  </Field>
                  {internal ? (
                    <Field id="wo-form-status" label={f('status')} className={FIELD}>
                      <Select value={status} onValueChange={(v) => setStatus(v as MockWo['status'])}>
                        <SelectTrigger id="wo-form-status" size="sm" className="w-full gap-1 px-2"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {WO_STATUSES.map((s) => <SelectItem key={s.id} value={s.key}><StatusLabel status={s.key} /></SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>
                  ) : null}
                  <Field id="wo-form-date" label={f('date')} className={cn(FIELD, 'col-span-2 md:col-span-1')}>
                    <div className="flex gap-1">
                      <Input id="wo-form-date" type="datetime-local" defaultValue="2026-12-27T08:14" disabled={!editDate} className={INPUT} />
                      <Button type="button" variant="outline" size="icon" className="size-8 shrink-0" aria-label={f('setDate')} onClick={() => setEditDate(true)}><Pencil /></Button>
                    </div>
                  </Field>
                </DataGroup>
                <DataGroup title={f('groupReferences')} columns="md:grid-cols-4">
                  {input('ro', col('ro'), wo?.ro)}
                  {input('po', col('po'), wo?.po)}
                  {input('tag', col('tag'), wo?.tag)}
                  {input('miles', f('miles'), '', 'number')}
                </DataGroup>
                <DataGroup title={f('salesperson')} columns={CONTACT_COLUMNS}>
                  {contact('salesperson', f('name'))}
                  {input('salespersonPhone', f('phone'), contacts.salesperson ? '(305) 555-0142' : '', 'tel')}
                  {input('salespersonEmail', f('email'), contacts.salesperson ? 'karen.holloway@example.com' : '', 'email', 'col-span-2 md:col-span-1')}
                </DataGroup>
                <DataGroup title={f('advisor')} columns={CONTACT_COLUMNS}>
                  {contact('advisor', f('name'))}
                  {input('advisorPhone', f('phone'), contacts.advisor ? '(305) 555-0187' : '', 'tel')}
                  {input('advisorEmail', f('email'), contacts.advisor ? 'luis.benavente@example.com' : '', 'email', 'col-span-2 md:col-span-1')}
                </DataGroup>
                <DataGroup title={f('technician')} columns="md:grid-cols-2">
                  <div className="col-span-2 md:col-span-1">
                    <Combo id="wo-form-technician" value={contacts.technician} onChange={(next) => setContacts((c) => ({ ...c, technician: next }))} items={CONTACTS} placeholder={f('technician')} />
                  </div>
                </DataGroup>
                <DataGroup title={f('delivery')} columns="md:grid-cols-2">
                  <div className="col-span-full flex flex-wrap items-center gap-2">
                    <SegmentedControl
                      value={when}
                      onValueChange={setWhen}
                      options={[{ value: 'spot', label: f('spot') }, { value: 'promise', label: f('promise') }] as const}
                      aria-label={f('delivery')}
                    />
                    {when === 'promise' ? (
                      <Input type="datetime-local" aria-label={f('promise')} defaultValue="2026-12-27T16:30" className={cn(INPUT, 'w-auto min-w-48 flex-1')} />
                    ) : null}
                    {when === 'promise' && dealerSide ? <p className="text-[11px] text-muted-foreground">{f('estimated', { time: '2H 30M' })}</p> : null}
                  </div>
                </DataGroup>
                <DataGroup title={f('notes')} columns="md:grid-cols-2">
                  <Input name="notes" aria-label={f('notes')} defaultValue={wo?.obs} className={cn(INPUT, 'col-span-full')} />
                </DataGroup>
              </div>
            </FormSection>

            <div className="flex min-h-0 min-w-0 flex-col gap-3">
              <FormSection title={f('services')} icon={Wrench} sectionClassName={cn(SECTION, 'flex min-h-0 flex-1 flex-col')} className="flex min-h-0 flex-1 flex-col gap-2 px-3 py-2">
                <div className="grid shrink-0 items-start gap-x-3 gap-y-2 sm:grid-cols-3">
                  <Field label={f('department')} required error={errors.department} className={FIELD}>
                    <Combo
                      id="wo-form-department"
                      value={department}
                      onChange={(next) => {
                        setDepartment(next)
                        setErrors((e) => ({ ...e, department: undefined }))
                      }}
                      items={departments}
                      placeholder={f('department')}
                    />
                  </Field>
                  {dealerSide ? (
                    <Field label={f('company')} required className={cn(FIELD, 'sm:col-span-2')}>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        <OptionTile className="py-1.5" selected={company === 'provider'} onSelect={() => setCompany('provider')} title="Seabreeze Detailing" />
                        <OptionTile className="py-1.5" selected={company === 'own'} onSelect={() => setCompany('own')} title={`${DEALERS[0].label} (${f('inHouse')})`} />
                      </div>
                    </Field>
                  ) : (
                    <Field label={f('service')} required className={cn(FIELD, 'sm:col-span-2')}>
                      <Combo id="wo-form-add-service" value={null} onChange={(o) => o && add(o.id)} items={SERVICES.filter((s) => !services.some((x) => x.id === s.id))} placeholder={f('addService')} />
                    </Field>
                  )}
                </div>
                {department?.label === 'Used Car' ? <p className="text-xs text-muted-foreground">{f('autoInvoice')}</p> : null}
                <div id="wo-form-services" tabIndex={-1} className="flex min-h-0 flex-1 flex-col gap-2">
                  {dealerSide ? dealerServices : providerServices}
                </div>
                {errors.services ? <FieldMessage message={errors.services} /> : null}
              </FormSection>
              <div className={cn('grid shrink-0 gap-3', internal && 'sm:grid-cols-2')}>
                {internal ? (
                  <FormSection title={f('employees')} icon={Users} sectionClassName={SECTION} className="px-3 py-2">
                    <EmployeesField value={employees} onChange={setEmployees} />
                  </FormSection>
                ) : null}
                <FormSection title={f('attachments')} icon={Paperclip} sectionClassName={SECTION} className="px-3 py-2">
                  <AttachmentPicker rules={ATTACHMENTS} files={files} onChange={setFiles} compact />
                </FormSection>
              </div>
            </div>
          </form>
        ) : null}
        {history}
      </FormDialog>
      <ConfirmActionDialog
        open={duplicate}
        onOpenChange={setDuplicate}
        tone="warning"
        title={f('duplicateTitle')}
        description={f('duplicateText', { vin: base.vin })}
        cancelLabel={t('common.cancel')}
        confirmLabel={f('duplicateConfirm')}
        confirmVariant="default"
        onConfirm={saved}
      />
    </>
  )
}
