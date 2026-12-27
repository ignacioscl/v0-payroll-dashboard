'use client'

import * as React from 'react'
import { CalendarClock, Car, ClipboardList, History, MessageSquare, Paperclip, Pencil, Plus, Save, Trash2, Users, Wrench, X } from 'lucide-react'
import { toast } from 'sonner'

import { FormDialog, FormSection } from '@/components/layout/form-dialog'
import { AttachmentPicker } from '@/components/shared/attachment-picker'
import { OptionTile } from '@/components/shared/option-tile'
import { SearchableCombobox } from '@/components/shared/searchable-combobox'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { EmployeePhoto } from '@/components/ttk/employee-combobox'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog'
import { FieldMessage } from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { AttachmentRules } from '@/lib/attachments/attachments'
import { useTranslation } from '@/lib/i18n/locale-context'
import { fmtMoney } from '@/lib/kpi-money'

import {
  CONTACTS, DEALERS, DEPARTMENTS, EMPLOYEES, SERVICES, WORK_ORDERS, WO_STATUSES, dealerName, type MockService, type MockWo,
} from './sample-data'
import { EmployeesField, Field, SimpleTable, StatusLabel } from './ui'

const FORM_ID = 'work-order-mock-form'
/** Los valores de Work Orders se fijan en la etapa 5 (plans/plan-wo-v0-e0-preparacion, D8). */
const ATTACHMENTS: AttachmentRules = { kinds: ['image', 'pdf'], maxMb: 10, reduceImage: null }

type Option = { id: number; label: string }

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
 * El formulario de la WO en un modal grande. `car` sin `wo` = la ficha del auto con «Create Work Order»; `dealerSide` =
 * la forma que ven los usuarios del dealer (proveedor en «Company», servicios con casillas, sin piecework).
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
  /** Sin «Create WO» se ve la ficha del auto con su historial, sin el botón de alta. */
  canCreate: boolean
  close: () => void
}) {
  const { t } = useTranslation()
  const f = (key: string, params?: Record<string, string | number>) => t(`workOrders.form.${key}`, params)
  const base = car ?? WORK_ORDERS[0]
  const dealerId = base.dealerId
  const departments = DEPARTMENTS.filter((d) => d.sublabel === dealerName(dealerId))
  const [creating, setCreating] = React.useState(Boolean(wo))
  const [department, setDepartment] = React.useState<Option | null>(wo ? (departments.find((d) => d.label === wo.department) ?? null) : null)
  const [company, setCompany] = React.useState<'provider' | 'own'>('provider')
  const [services, setServices] = React.useState<MockService[]>(wo?.services ?? [])
  const [employees, setEmployees] = React.useState<number[]>(wo?.employees ?? [])
  const [status, setStatus] = React.useState(wo?.status ?? 'inTransit')
  const [when, setWhen] = React.useState<'spot' | 'promise'>(wo?.promise ? 'promise' : 'spot')
  const [editDate, setEditDate] = React.useState(false)
  const [files, setFiles] = React.useState<File[]>([])
  const [noteOf, setNoteOf] = React.useState<number | null>(null)
  const [pieceworkOf, setPieceworkOf] = React.useState<number | null>(null)
  const [errors, setErrors] = React.useState<{ department?: string; services?: string }>({})
  const [duplicate, setDuplicate] = React.useState(false)
  const [contacts, setContacts] = React.useState<Record<string, Option | null>>({
    salesperson: CONTACTS.find((c) => c.label === wo?.sp) ?? null,
    advisor: CONTACTS.find((c) => c.label === wo?.sa) ?? null,
    technician: CONTACTS.find((c) => c.label === wo?.tech) ?? null,
  })
  const inHouse = dealerSide && company === 'own'
  const provider = !dealerSide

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
    const first = next.department ? 'wo-form-department' : next.services ? 'wo-form-services' : null
    if (first) {
      const el = document.getElementById(first)
      el?.scrollIntoView({ block: 'center' })
      ;(el?.querySelector<HTMLElement>('button') ?? el)?.focus()
      return
    }
    // El aviso de WO repetida sale solo en el alta y con el mismo servicio en el mismo auto.
    if (!wo && WORK_ORDERS.some((w) => w.vin === base.vin && w.services.some((s) => services.some((x) => x.id === s.id)))) setDuplicate(true)
    else saved()
  }
  const input = (key: string, label: string, value = '', type?: string) => (
    <Field id={`wo-form-${key}`} label={label}>
      <Input id={`wo-form-${key}`} name={key} type={type} defaultValue={value} />
    </Field>
  )

  const serviceRow = (s: MockService) => (
    <li key={s.id} className="space-y-3 rounded-lg border border-border p-3">
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-[10rem] flex-1">
          <p className="text-sm font-medium">
            {s.name}
            {s.noteRequired && !s.note ? <span className="ml-2 text-xs text-destructive">* {f('commentRequired')}</span> : null}
          </p>
          {s.note ? <p className="text-xs text-muted-foreground">{s.note}</p> : null}
        </div>
        {(
          [
            ['qty', f('qty'), 1],
            ['price', f('price'), 0.01],
            ['piecework', f('piecework'), 0.01],
          ] as const
        ).map(([key, label, step]) => (
          <Field key={key} id={`wo-service-${s.id}-${key}`} label={label} className="w-24 space-y-1">
            <Input
              id={`wo-service-${s.id}-${key}`}
              type="number"
              min={key === 'qty' ? 1 : 0}
              step={step}
              value={s[key]}
              onChange={(e) => patch(s.id, { [key]: Number(e.target.value) })}
              className="h-8 text-right tabular-nums"
            />
          </Field>
        ))}
        <div className="flex gap-1">
          <Button type="button" variant="outline" size="icon" className="size-8" aria-label={f('comment', { service: s.name })} onClick={() => setNoteOf(noteOf === s.id ? null : s.id)}><MessageSquare /></Button>
          <Button type="button" variant="outline" size="icon" className="size-8" aria-label={f('pieceworkByEmployee')} disabled={employees.length === 0} onClick={() => setPieceworkOf(pieceworkOf === s.id ? null : s.id)}><Users /></Button>
          <Button type="button" variant="outline" size="icon" className="size-8 text-destructive" aria-label={f('removeService')} onClick={() => remove(s.id)}><Trash2 /></Button>
        </div>
      </div>
      {noteOf === s.id ? noteField(s) : null}
      {pieceworkOf === s.id ? (
        <Field label={f('pieceworkByEmployee')}>
          <ul className="space-y-2">
            {EMPLOYEES.filter((e) => employees.includes(e.id)).map((e) => (
              <li key={e.id} className="flex items-center gap-2 text-sm">
                <EmployeePhoto employee={e} size="xs" />
                <span className="min-w-0 flex-1">{e.nombre}</span>
                <Input type="number" step={0.01} min={0} aria-label={`${f('piecework')} ${e.nombre}`} defaultValue={(s.piecework / employees.length).toFixed(2)} className="h-8 w-24 text-right tabular-nums" />
              </li>
            ))}
          </ul>
        </Field>
      ) : null}
    </li>
  )
  const noteField = (s: MockService) => (
    <Field id={`wo-service-${s.id}-note`} label={f('comment', { service: s.name })} required={s.noteRequired}>
      <Input id={`wo-service-${s.id}-note`} value={s.note ?? ''} onChange={(e) => patch(s.id, { note: e.target.value })} />
    </Field>
  )
  const dealerServices = (
    <ul className="grid gap-2 sm:grid-cols-2">
      {SERVICES.map((s) => {
        const chosen = services.find((x) => x.id === s.id)
        return (
          <li key={s.id} className="rounded-lg border border-border p-3">
            <div className="flex items-center gap-3">
              <Checkbox id={`wo-check-${s.id}`} checked={Boolean(chosen)} onCheckedChange={(v) => (v ? add(s.id) : remove(s.id))} />
              <label htmlFor={`wo-check-${s.id}`} className="min-w-0 flex-1 cursor-pointer text-sm">
                {s.label} <span className="text-muted-foreground">({fmtMoney(s.price)})</span>
              </label>
              {chosen ? (
                <Button type="button" variant="ghost" size="icon" className="size-7" aria-label={f('comment', { service: s.label })} onClick={() => setNoteOf(noteOf === s.id ? null : s.id)}><Pencil className="size-3.5" /></Button>
              ) : null}
            </div>
            {chosen && noteOf === s.id ? <div className="pt-3">{noteField(chosen)}</div> : null}
          </li>
        )
      })}
    </ul>
  )

  const total = (key: 'price' | 'piecework') => services.reduce((sum, s) => sum + s[key] * (key === 'price' ? s.qty : 1), 0)
  const history = WORK_ORDERS.filter((w) => w.vin === base.vin)

  return (
    <>
      <FormDialog
        open
        onOpenChange={(open) => !open && close()}
        title={wo ? f('editTitle', { wo: wo.wo, dealer: dealerName(dealerId) }) : creating ? f('createTitle', { dealer: dealerName(dealerId) }) : f('carTitle', { vin: base.vin })}
        footer={
          <>
            <Button type="button" variant="outline" onClick={close}><X />{t(creating ? 'common.cancel' : 'common.close')}</Button>
            {creating ? (
              <Button type="submit" form={FORM_ID}><Save />{f('save')}</Button>
            ) : canCreate ? (
              <Button type="button" onClick={() => setCreating(true)}><Plus />{f('create')}</Button>
            ) : null}
          </>
        }
      >
        <div className="space-y-4">
          <FormSection
            title={f('car')}
            icon={Car}
            actions={<Button type="button" variant="outline" size="sm"><Pencil />{f('editCar')}</Button>}
          >
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3 lg:grid-cols-6">
              {(
                [
                  [t('workOrders.columns.vin'), base.vin], [t('workOrders.columns.stock'), base.stock], [f('year'), base.year],
                  [f('make'), base.make], [f('model'), base.model], [f('color'), base.color],
                ] as const
              ).map(([label, value]) => (
                <div key={label} className="min-w-0">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="break-words font-medium">{value}</dd>
                </div>
              ))}
            </dl>
          </FormSection>

          {creating ? (
            <form id={FORM_ID} onSubmit={submit} noValidate className="space-y-4">
              <FormSection title={f('data')} icon={ClipboardList} className="space-y-4">
                {dealerSide ? (
                  <Field label={f('company')} required>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      <OptionTile selected={company === 'provider'} onSelect={() => setCompany('provider')} title="Seabreeze Detailing" />
                      <OptionTile selected={company === 'own'} onSelect={() => setCompany('own')} title={`${DEALERS[0].label} (${f('inHouse')})`} description={f('inHouseHint')} />
                    </div>
                  </Field>
                ) : null}
                <div className="grid items-start gap-4 sm:grid-cols-2 lg:grid-cols-4">
                  <Field label={f('department')} required error={errors.department}>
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
                  <Field id="wo-form-number" label={f('number')}>
                    <Input id="wo-form-number" value={wo?.wo ?? ''} placeholder={f('numberAuto')} disabled readOnly />
                  </Field>
                  <Field id="wo-form-date" label={f('date')}>
                    <div className="flex gap-1">
                      <Input id="wo-form-date" type="datetime-local" defaultValue="2026-12-27T08:14" disabled={!editDate} />
                      <Button type="button" variant="outline" size="icon" aria-label={f('setDate')} onClick={() => setEditDate(true)}><Pencil /></Button>
                    </div>
                  </Field>
                  {provider || inHouse ? (
                    <Field id="wo-form-status" label={f('status')}>
                      <Select value={status} onValueChange={(v) => setStatus(v as MockWo['status'])}>
                        <SelectTrigger id="wo-form-status" className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {WO_STATUSES.map((s) => <SelectItem key={s.id} value={s.key}><StatusLabel status={s.key} /></SelectItem>)}
                        </SelectContent>
                      </Select>
                    </Field>
                  ) : null}
                  {input('ro', t('workOrders.columns.ro'), wo?.ro)}
                  {input('po', t('workOrders.columns.po'), wo?.po)}
                  {input('tag', t('workOrders.columns.tag'), wo?.tag)}
                  {input('miles', f('miles'), '', 'number')}
                  {(['salesperson', 'advisor', 'technician'] as const).map((key) => (
                    <Field key={key} label={f(key)}>
                      <Combo id={`wo-form-${key}`} value={contacts[key]} onChange={(next) => setContacts((c) => ({ ...c, [key]: next }))} items={CONTACTS} placeholder={f(key)} />
                    </Field>
                  ))}
                  {input('salespersonPhone', f('salespersonPhone'), contacts.salesperson ? '(305) 555-0142' : '', 'tel')}
                  {input('salespersonEmail', f('salespersonEmail'), contacts.salesperson ? 'karen.holloway@example.com' : '', 'email')}
                </div>
                {input('notes', f('notes'), wo?.obs)}
              </FormSection>

              <FormSection title={f('services')} icon={Wrench} className="space-y-3">
                <div id="wo-form-services" tabIndex={-1} className="space-y-3">
                  {dealerSide ? (
                    dealerServices
                  ) : (
                    <>
                      <Combo id="wo-form-add-service" value={null} onChange={(o) => o && add(o.id)} items={SERVICES.filter((s) => !services.some((x) => x.id === s.id))} placeholder={f('addService')} />
                      <ul className="space-y-2">{services.map(serviceRow)}</ul>
                    </>
                  )}
                </div>
                {errors.services ? <FieldMessage message={errors.services} /> : null}
                {services.length > 0 ? (
                  <p className="flex flex-wrap justify-end gap-x-6 text-sm font-semibold tabular-nums">
                    <span>{f('total')}: {fmtMoney(total('price'))}</span>
                    {provider ? <span>{f('piecework')}: {fmtMoney(total('piecework'))}</span> : null}
                  </p>
                ) : null}
                {department?.label === 'Used Car' ? (
                  <Alert><AlertDescription>{f('autoInvoice')}</AlertDescription></Alert>
                ) : null}
              </FormSection>

              <div className="grid items-start gap-4 lg:grid-cols-2">
                <FormSection title={f('delivery')} icon={CalendarClock} className="space-y-3">
                  <SegmentedControl
                    value={when}
                    onValueChange={setWhen}
                    options={[{ value: 'spot', label: f('spot') }, { value: 'promise', label: f('promise') }] as const}
                    aria-label={f('delivery')}
                  />
                  {when === 'promise' ? (
                    <Field id="wo-form-promise" label={f('promise')} required hint={dealerSide ? f('estimated', { time: '2H 30M' }) : undefined}>
                      <Input id="wo-form-promise" type="datetime-local" defaultValue="2026-12-27T16:30" />
                    </Field>
                  ) : null}
                </FormSection>
                {provider || inHouse ? (
                  <FormSection title={f('employees')} icon={Users}>
                    <EmployeesField value={employees} onChange={setEmployees} />
                  </FormSection>
                ) : null}
                <FormSection title={f('attachments')} icon={Paperclip}>
                  <AttachmentPicker rules={ATTACHMENTS} files={files} onChange={setFiles} />
                </FormSection>
              </div>
            </form>
          ) : null}

          <FormSection title={f('history')} icon={History}>
            <SimpleTable<MockWo>
              tableId="work-orders-mock-car-history"
              flex="services"
              rows={history}
              columns={[
                { id: 'wo', title: t('workOrders.columns.wo'), size: 95, cell: (w) => w.wo },
                { id: 'date', title: t('workOrders.columns.date'), size: 95, cell: (w) => w.date },
                { id: 'status', title: t('workOrders.columns.status'), size: 115, cell: (w) => <StatusLabel status={w.status} /> },
                { id: 'department', title: t('workOrders.columns.department'), size: 115, cell: (w) => w.department },
                { id: 'services', title: t('workOrders.columns.services'), size: 180, cell: (w) => w.services.map((s) => s.name).join(', ') },
                { id: 'price', title: t('workOrders.columns.price'), size: 90, numeric: true, cell: (w) => fmtMoney(w.services.reduce((n, s) => n + s.price * s.qty, 0)) },
                { id: 'ro', title: t('workOrders.columns.ro'), size: 80, cell: (w) => w.ro || '—' },
                { id: 'po', title: t('workOrders.columns.po'), size: 80, cell: (w) => w.po || '—' },
              ]}
            />
          </FormSection>
        </div>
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
