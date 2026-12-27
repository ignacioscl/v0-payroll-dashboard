'use client'

import * as React from 'react'
import {
  Car, ClipboardCheck, FileText, History, KeyRound, MapPin, MessageSquareText, Paperclip, Pencil, RefreshCw, RotateCcw, Save, Settings2,
  SquareCheck, SquareX, Trash2,
} from 'lucide-react'
import { toast } from 'sonner'

import { BillingActionDialog, BillingActionSection, BillingOptionTile, BillingToggleRow } from '@/components/billing/billing-action-dialog'
import { ImageViewer } from '@/components/shared/image-viewer'
import { MapEmbed } from '@/components/shared/map-embed'
import { SearchableCombobox } from '@/components/shared/searchable-combobox'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { ConfirmActionDialog } from '@/components/ui/confirm-action-dialog'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/lib/i18n/locale-context'
import { cn } from '@/lib/utils'

import { CONTACTS, DAMAGED_CELLS, SAMPLE_POINT, WO_STATUSES, carPicture, type MockService, type MockWo, type WoStatus } from './sample-data'
import { EmployeesField, Field, SimpleTable, StatusLabel } from './ui'
import { ExcelDialog, PrintDialog } from './wo-output'
import { WoForm } from './wo-form'

type OneWoKind =
  | 'status' | 'approve' | 'unapprove' | 'inspect' | 'activate' | 'photos' | 'damages' | 'attachments' | 'woMap' | 'carMap' | 'key'
  | 'surveys' | 'log' | 'updateStock'

export type WoDialog =
  | { kind: OneWoKind; wo: MockWo }
  | { kind: 'delete' | 'bulk' | 'print' | 'excel'; wos: MockWo[] }
  | { kind: 'field'; wo: MockWo; field: 'ro' | 'po' | 'stock' }
  | { kind: 'removeService'; wo: MockWo; service: MockService }
  | { kind: 'form'; wo: MockWo | null; car?: MockWo }
  | null

type Close = () => void

/** Todos los cuadros de la maqueta. Ninguno guarda: confirman con el mismo aviso que va a dar la pantalla. */
export function WoDialogs({ dialog, close, dealerSide, canCreate }: { dialog: WoDialog; close: Close; dealerSide: boolean; canCreate: boolean }) {
  const { t } = useTranslation()
  if (!dialog) return null
  const done = (key: string, params?: Record<string, string | number>) => {
    toast.success(t(`workOrders.${key}`, params))
    close()
  }
  const confirm = (
    section: string,
    keys: { title: string; text: string; confirm: string; done: string },
    params: Record<string, string | number>,
    look: { tone: 'danger' | 'info' | 'success'; icon: typeof Trash2 },
  ) => (
    <ConfirmActionDialog
      open
      onOpenChange={(open) => !open && close()}
      tone={look.tone}
      icon={look.icon}
      title={t(`workOrders.${section}.${keys.title}`)}
      description={t(`workOrders.${section}.${keys.text}`, params)}
      cancelLabel={t('common.cancel')}
      confirmLabel={t(`workOrders.${section}.${keys.confirm}`)}
      confirmIcon={look.icon}
      onConfirm={() => done(keys.done, params)}
    />
  )

  switch (dialog.kind) {
    case 'form':
      return <WoForm wo={dialog.wo} car={dialog.wo ?? dialog.car ?? null} dealerSide={dealerSide} canCreate={canCreate} close={close} />
    case 'print':
      return <PrintDialog wos={dialog.wos} close={close} />
    case 'excel':
      return <ExcelDialog wos={dialog.wos} close={close} />
    case 'bulk':
      return <BulkDialog wos={dialog.wos} close={close} />
    case 'field':
      return <FieldDialog wo={dialog.wo} field={dialog.field} close={close} />
    case 'delete': {
      const many = dialog.wos.length > 1
      return confirm(
        'remove',
        { title: 'title', text: many ? 'manyText' : 'text', confirm: 'confirm', done: many ? 'remove.manyDone' : 'remove.done' },
        many ? { n: dialog.wos.length } : { wo: dialog.wos[0]?.wo ?? '' },
        { tone: 'danger', icon: Trash2 },
      )
    }
    case 'activate':
      return confirm(
        'remove',
        { title: 'activateTitle', text: 'activateText', confirm: 'activateConfirm', done: 'remove.activateDone' },
        { wo: dialog.wo.wo },
        { tone: 'info', icon: RotateCcw },
      )
    case 'approve':
      return confirm('approve', { title: 'title', text: 'text', confirm: 'confirm', done: 'approve.done' }, { wo: dialog.wo.wo }, { tone: 'success', icon: SquareCheck })
    case 'updateStock':
      return confirm(
        'detail',
        { title: 'updateStockTitle', text: 'updateStockText', confirm: 'updateStockConfirm', done: 'field.saved' },
        { stock: `${dialog.wo.stock}A` },
        { tone: 'info', icon: RefreshCw },
      )
    case 'removeService':
      return confirm(
        'detail',
        { title: 'removeTitle', text: 'removeText', confirm: 'removeConfirm', done: 'field.saved' },
        { wo: dialog.wo.wo, service: dialog.service.name },
        { tone: 'danger', icon: Trash2 },
      )
    case 'unapprove':
      return <UnapproveDialog wo={dialog.wo} close={close} />
    case 'inspect':
      return <InspectDialog wo={dialog.wo} close={close} />
    case 'status':
      return <StatusDialog wo={dialog.wo} close={close} />
    case 'photos':
      return (
        <ImageViewer
          open
          onOpenChange={(open) => !open && close()}
          title={t('workOrders.media.photosTitle', { wo: dialog.wo.wo })}
          images={Array.from({ length: dialog.wo.photos }, (_, i) => ({
            src: carPicture(dialog.wo.paint, i),
            alt: t('workOrders.media.photoAlt', { n: i + 1, wo: dialog.wo.wo }),
          }))}
        />
      )
    default:
      return <InfoDialog kind={dialog.kind} wo={dialog.wo} close={close} />
  }
}

/** Los cuadros que solo muestran: daños, adjuntos, mapas, llave, encuestas e historial. */
function InfoDialog({ kind, wo, close }: { kind: OneWoKind; wo: MockWo; close: Close }) {
  const { t } = useTranslation()
  const m = (key: string, params?: Record<string, string | number>) => t(`workOrders.media.${key}`, params)
  const log = (key: string, params?: Record<string, string | number>) => t(`workOrders.log.${key}`, params)
  const status = (key: WoStatus) => t(`workOrders.status.${key}`)
  const views = {
    damages: { icon: Car, title: m('damagesTitle', { wo: wo.wo }), subtitle: m('damagesHint'), body: <Damages /> },
    attachments: {
      icon: Paperclip,
      title: m('attachmentsTitle', { wo: wo.wo }),
      body: <Attachments count={wo.attachments} paint={wo.paint} />,
    },
    woMap: { icon: MapPin, title: m('woMapTitle', { wo: wo.wo }), body: <MapEmbed {...SAMPLE_POINT} title={m('woMapTitle', { wo: wo.wo })} /> },
    carMap: { icon: MapPin, title: m('carMapTitle', { vin: wo.vin }), body: <MapEmbed {...SAMPLE_POINT} title={m('carMapTitle', { vin: wo.vin })} /> },
    key: {
      icon: KeyRound,
      title: m('keyTitle', { vin: wo.vin }),
      body: (
        <SimpleTable
          tableId="work-orders-mock-key"
          flex="note"
          rows={[
            { id: 3, author: 'Devin Hartwell', date: '12/27/2026 08:20 AM', action: m('keyTaken'), note: 'Bay 4' },
            { id: 2, author: 'Tomás Ibarra', date: '12/26/2026 05:42 PM', action: m('keyReturned'), note: '' },
            { id: 1, author: 'Tomás Ibarra', date: '12/26/2026 10:05 AM', action: m('keyTaken'), note: 'Moved to the back lot' },
          ]}
          columns={[
            { id: 'author', title: log('author'), size: 130, cell: (r) => r.author },
            { id: 'date', title: log('date'), size: 150, cell: (r) => r.date },
            { id: 'action', title: m('keyAction'), size: 110, cell: (r) => r.action },
            { id: 'note', title: m('note'), size: 140, cell: (r) => r.note || '—' },
          ]}
        />
      ),
    },
    surveys: {
      icon: MessageSquareText,
      title: m('surveysTitle', { wo: wo.wo }),
      body: (
        <SimpleTable
          tableId="work-orders-mock-surveys"
          flex="author"
          rows={[
            { id: 1, author: 'Karen Holloway', date: '12/27/2026 11:12 AM' },
            { id: 2, author: 'Luis Benavente', date: '12/27/2026 11:40 AM' },
          ]}
          columns={[
            { id: 'date', title: log('date'), size: 150, cell: (r) => r.date },
            { id: 'author', title: log('author'), size: 140, cell: (r) => r.author },
            { id: 'view', title: t('workOrders.columns.actions'), size: 90, cell: () => <Button type="button" variant="outline" size="sm">{m('surveyView')}</Button> },
          ]}
        />
      ),
    },
    log: {
      icon: History,
      title: log('title', { wo: wo.wo }),
      subtitle: log('total', { age: wo.age || '—' }),
      body: (
        <SimpleTable
          tableId="work-orders-mock-log"
          flex="change"
          rows={[
            { id: 4, change: `Change Status from ${status('arrived')} to ${status('inProcess')}`, author: 'Devin Hartwell', date: '12/27/2026 09:02 AM', age: '31M', source: 'MOBILE' },
            { id: 3, change: `WO ${wo.wo} approved by m.quintana`, author: 'Marisol Quintana', date: '12/27/2026 08:31 AM', age: '10M', source: 'WEB' },
            { id: 2, change: `Change Status from ${status('inTransit')} to ${status('arrived')}`, author: 'Tomás Ibarra', date: '12/27/2026 08:21 AM', age: '7M', source: 'MOBILE' },
            { id: 1, change: `WO ${wo.wo} created`, author: wo.createdBy, date: `${wo.date} ${wo.time}`, age: '', source: 'WEB' },
          ]}
          columns={[
            { id: 'change', title: log('change'), size: 200, cell: (r) => r.change },
            { id: 'author', title: log('author'), size: 130, cell: (r) => r.author },
            { id: 'date', title: log('date'), size: 150, cell: (r) => r.date },
            { id: 'age', title: log('elapsed'), size: 140, cell: (r) => r.age || '—' },
            { id: 'source', title: log('source'), size: 80, cell: (r) => r.source },
          ]}
        />
      ),
    },
  }
  const view: { icon: typeof Car; title: string; subtitle?: string; body: React.ReactNode } | undefined = views[kind as keyof typeof views]
  if (!view) return null
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      tone="slate"
      icon={view.icon}
      title={view.title}
      subtitle={view.subtitle}
      cancelLabel={t('common.close')}
      focusCancel
      className={kind === 'damages' ? 'sm:max-w-md' : 'sm:max-w-3xl'}
    >
      {view.body}
    </BillingActionDialog>
  )
}

function Attachments({ count, paint }: { count: number; paint: string }) {
  const { t } = useTranslation()
  if (count === 0) return <p className="text-sm text-muted-foreground">{t('workOrders.media.attachmentsEmpty')}</p>
  return (
    <ul className="grid gap-3 sm:grid-cols-2">
      <li className="overflow-hidden rounded-lg border border-border">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={carPicture(paint, 0)} alt="intake-photo.jpg" className="aspect-video w-full object-cover" />
        <span className="block px-3 py-2 text-sm">intake-photo.jpg</span>
      </li>
      {count > 1 ? (
        <li className="flex items-center gap-3 rounded-lg border border-border px-3 py-2 text-sm">
          <FileText className="size-5 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0 flex-1 break-words">signed-work-order.pdf</span>
          <Button type="button" variant="outline" size="sm">{t('workOrders.media.openFile')}</Button>
        </li>
      ) : null}
    </ul>
  )
}

/** El dibujo del auto visto de arriba, en 14 × 8 cuadros, con los dañados marcados. Solo se mira. */
function Damages() {
  const { t } = useTranslation()
  return (
    <div className="space-y-3">
      <p className="text-center text-sm font-medium">{t('workOrders.media.damagesCount', { n: DAMAGED_CELLS.length })}</p>
      <div className="relative mx-auto w-52">
        <svg viewBox="0 0 160 280" className="w-full" aria-hidden>
          <rect x="22" y="8" width="116" height="264" rx="42" className="fill-muted stroke-foreground/50" strokeWidth="2" />
          <path d="M36 92q44-24 88 0l-10 30H46zM44 206h72l8 28q-44 18-88 0z" className="fill-foreground/20 stroke-foreground/40" />
          <rect x="44" y="126" width="72" height="76" rx="6" className="fill-background stroke-foreground/40" />
          <path d="M22 118l-12-8v12zM138 118l12-8v12z" className="fill-foreground/50" />
        </svg>
        <div className="absolute inset-0 grid grid-cols-8 grid-rows-[repeat(14,minmax(0,1fr))]">
          {Array.from({ length: 14 * 8 }, (_, i) => (
            <span key={i} className={cn('border border-border/50', DAMAGED_CELLS.includes(i) && 'border-destructive bg-destructive/50')} />
          ))}
        </div>
      </div>
    </div>
  )
}

function StatusTiles({ value, onChange }: { value: WoStatus | null; onChange: (next: WoStatus) => void }) {
  const { t } = useTranslation()
  return (
    <div className="grid gap-1.5 sm:grid-cols-2">
      {WO_STATUSES.map((s) => (
        <BillingOptionTile key={s.id} selected={value === s.key} onSelect={() => onChange(s.key)} title={t(`workOrders.status.${s.key}`)} />
      ))}
    </div>
  )
}

function StatusDialog({ wo, close }: { wo: MockWo; close: Close }) {
  const { t } = useTranslation()
  const s = (key: string, params?: Record<string, string | number>) => t(`workOrders.statusDialog.${key}`, params)
  const [status, setStatus] = React.useState<WoStatus>(wo.status)
  const [employees, setEmployees] = React.useState(wo.employees)
  const [note, setNote] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const noteRef = React.useRef<HTMLTextAreaElement>(null)
  const save = () => {
    if (status === 'pause' && status !== wo.status && !note.trim()) {
      setError(s('noteRequired'))
      noteRef.current?.focus()
      return
    }
    toast.success(s('done', { wo: wo.wo }))
    close()
  }
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      icon={RefreshCw}
      title={s('title', { wo: wo.wo })}
      subtitle={s('current', { status: t(`workOrders.status.${wo.status}`) })}
      cancelLabel={t('common.cancel')}
      confirmLabel={s('save')}
      confirmIcon={Save}
      onConfirm={save}
      className="sm:max-w-2xl"
    >
      <BillingActionSection title={s('status')}>
        <StatusTiles
          value={status}
          onChange={(next) => {
            setStatus(next)
            setError(null)
          }}
        />
      </BillingActionSection>
      <Field label={s('employee')}>
        <EmployeesField value={employees} onChange={setEmployees} />
      </Field>
      {status !== wo.status ? (
        <Field id="wo-status-note" label={s('note')} required={status === 'pause'} error={error}>
          <Textarea ref={noteRef} id="wo-status-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={error ? true : undefined} />
        </Field>
      ) : null}
      <BillingActionSection title={s('log')}>
        <SimpleTable
          tableId="work-orders-mock-status-log"
          flex="note"
          rows={[
            { id: 3, date: '12/27/2026 09:02 AM', status: wo.status, author: 'Devin Hartwell', elapsed: '3H 12M', note: '' },
            { id: 2, date: '12/27/2026 08:21 AM', status: 'arrived' as WoStatus, author: 'Tomás Ibarra', elapsed: '41M', note: '' },
            { id: 1, date: '12/27/2026 08:14 AM', status: 'inTransit' as WoStatus, author: wo.createdBy, elapsed: '7M', note: '' },
          ]}
          columns={[
            {
              id: 'date',
              title: t('workOrders.log.date'),
              size: 165,
              cell: (r) => (
                <span className="inline-flex items-center gap-1">
                  {r.date}
                  {r.id === 3 && r.status === 'completed' ? (
                    <Button type="button" variant="ghost" size="icon" className="size-6" aria-label={s('editCompleted')}><Pencil className="size-3" /></Button>
                  ) : null}
                </span>
              ),
            },
            { id: 'status', title: t('workOrders.columns.status'), size: 115, cell: (r) => <StatusLabel status={r.status} /> },
            { id: 'author', title: t('workOrders.log.author'), size: 130, cell: (r) => r.author },
            { id: 'elapsed', title: s('elapsed'), size: 110, cell: (r) => r.elapsed },
            { id: 'note', title: s('note'), size: 80, cell: (r) => r.note || '—' },
          ]}
        />
      </BillingActionSection>
    </BillingActionDialog>
  )
}

function BulkDialog({ wos, close }: { wos: MockWo[]; close: Close }) {
  const { t } = useTranslation()
  const b = (key: string, params?: Record<string, string | number>) => t(`workOrders.bulk.${key}`, params)
  const [status, setStatus] = React.useState<WoStatus | null>(null)
  const [employees, setEmployees] = React.useState<number[]>([])
  const [note, setNote] = React.useState('')
  const [noteError, setNoteError] = React.useState<string | null>(null)
  const [notify, setNotify] = React.useState(false)
  const [flags, setFlags] = React.useState({ po: true, ro: false })
  const [errors, setErrors] = React.useState<{ id: number; wo: string; reason: string }[]>([])
  const oneDealer = new Set(wos.map((w) => w.dealerId)).size === 1
  const done = () => {
    toast.success(b('done'))
    close()
  }
  const apply = () => {
    if (status === 'pause' && !note.trim()) {
      setNoteError(t('workOrders.statusDialog.noteRequired'))
      return
    }
    // Las que no se pueden cambiar quedan en la lista con su motivo.
    const failed = wos.flatMap((w) =>
      status === 'completed' && w.approved === 'no'
        ? [{ id: w.id, wo: w.wo, reason: b('errorNotApproved') }]
        : status !== 'completed' && w.status === 'completed'
          ? [{ id: w.id, wo: w.wo, reason: b('errorLocked') }]
          : [],
    )
    if (failed.length === 0) done()
    else setErrors(failed)
  }
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      icon={Settings2}
      title={b('title', { n: wos.length })}
      cancelLabel={t('common.close')}
      className="sm:max-w-2xl"
    >
      {!oneDealer ? (
        <Alert variant="destructive">
          <AlertDescription>{b('oneDealer')}</AlertDescription>
        </Alert>
      ) : (
        <>
          {errors.length > 0 ? (
            <div className="space-y-2" role="alert">
              <h3 className="text-sm font-semibold text-destructive">{b('errorsTitle', { n: errors.length })}</h3>
              <SimpleTable
                tableId="work-orders-mock-bulk-errors"
                flex="reason"
                rows={errors}
                columns={[
                  { id: 'wo', title: t('workOrders.columns.wo'), size: 100, cell: (r) => r.wo },
                  { id: 'reason', title: b('error'), size: 220, cell: (r) => r.reason },
                ]}
              />
            </div>
          ) : null}
          <BillingActionSection title={b('statusSection')}>
            <StatusTiles
              value={status}
              onChange={(next) => {
                setStatus(next)
                setNoteError(null)
              }}
            />
            {status === 'completed' ? (
              <>
                <Field label={b('employees')}><EmployeesField value={employees} onChange={setEmployees} /></Field>
                <BillingToggleRow checked={notify} onCheckedChange={setNotify} title={b('notify')} />
              </>
            ) : null}
            {status ? (
              <Field id="wo-bulk-note" label={t('workOrders.statusDialog.note')} required={status === 'pause'} error={noteError}>
                <Textarea id="wo-bulk-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            ) : null}
            <Button type="button" size="sm" disabled={!status} onClick={apply}><RefreshCw />{b('apply')}</Button>
          </BillingActionSection>
          <BillingActionSection title={b('approveSection')}>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={done}><SquareCheck />{b('approveAll')}</Button>
              <Button type="button" variant="outline" size="sm" onClick={done}><SquareX />{b('unapproveAll')}</Button>
            </div>
          </BillingActionSection>
          <BillingActionSection title={b('flagsSection')}>
            <div className="grid gap-1.5 sm:grid-cols-2">
              <BillingToggleRow checked={flags.po} onCheckedChange={(po) => setFlags((f) => ({ ...f, po }))} title={b('flagPo')} />
              <BillingToggleRow checked={flags.ro} onCheckedChange={(ro) => setFlags((f) => ({ ...f, ro }))} title={b('flagRo')} />
            </div>
            <Button type="button" variant="outline" size="sm" disabled={!flags.po && !flags.ro} onClick={done}>{b('removeFlags')}</Button>
          </BillingActionSection>
          <BillingActionSection title={b('stockSection')} hint={b('stockHint')}>
            <Button type="button" variant="outline" size="sm" className="text-destructive" onClick={done}><Trash2 />{b('removeStock')}</Button>
          </BillingActionSection>
        </>
      )}
    </BillingActionDialog>
  )
}

function UnapproveDialog({ wo, close }: { wo: MockWo; close: Close }) {
  const { t } = useTranslation()
  const [note, setNote] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const ref = React.useRef<HTMLInputElement>(null)
  const save = () => {
    if (!note.trim()) {
      setError(t('workOrders.approve.unNoteRequired'))
      ref.current?.focus()
      return
    }
    toast.success(t('workOrders.approve.unDone', { wo: wo.wo }))
    close()
  }
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      tone="danger"
      icon={SquareX}
      title={t('workOrders.approve.unTitle', { wo: wo.wo })}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('workOrders.approve.unConfirm')}
      confirmIcon={SquareX}
      onConfirm={save}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <Field id="wo-unapprove-note" label={t('workOrders.approve.unNote')} required error={error}>
          <Input ref={ref} id="wo-unapprove-note" maxLength={32} value={note} onChange={(e) => setNote(e.target.value)} aria-invalid={error ? true : undefined} />
        </Field>
      </form>
    </BillingActionDialog>
  )
}

function InspectDialog({ wo, close }: { wo: MockWo; close: Close }) {
  const { t } = useTranslation()
  const i = (key: string, params?: Record<string, string | number>) => t(`workOrders.inspect.${key}`, params)
  const inspected = wo.approved === 'inspected'
  const [contact, setContact] = React.useState<(typeof CONTACTS)[number] | null>(null)
  const [term, setTerm] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const [extra, setExtra] = React.useState<'signature' | 'location' | null>(null)
  const items = CONTACTS.filter((c) => c.label.toLowerCase().includes(term.trim().toLowerCase()))
  // Un nombre que no está en la lista se puede usar tal como se escribió.
  const options = term.trim() && items.length === 0 ? [{ id: 0, label: term.trim() }] : items
  const save = () => {
    if (!inspected && !contact) {
      setError(i('inspectedByRequired'))
      return
    }
    toast.success(i('done'))
    close()
  }
  const pair = (label: string, value: string) => (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{value}</dd>
    </div>
  )
  if (extra) {
    return (
      <BillingActionDialog
        open
        onOpenChange={(open) => !open && setExtra(null)}
        tone="slate"
        icon={extra === 'signature' ? Pencil : MapPin}
        title={i(extra === 'signature' ? 'signatureTitle' : 'locationTitle', { wo: wo.wo })}
        cancelLabel={t('common.close')}
      >
        {extra === 'location' ? (
          <MapEmbed {...SAMPLE_POINT} title={i('locationTitle', { wo: wo.wo })} />
        ) : (
          <svg viewBox="0 0 320 120" className="w-full rounded-lg border border-border bg-white" role="img" aria-label={i('signatureTitle', { wo: wo.wo })}>
            <path d="M34 78c18-48 34-52 30-18-3 24-14 34-10 14 6-26 28-30 26-8-1 14 12 10 20-4 8-16 18-10 12 4s14 8 24-8c12-22 22-38 24-26 2 16-24 48-14 42 12-8 18-22 30-20 10 2-4 20 8 18 16-2 26-16 40-16 16 0 22 6 58-4" fill="none" stroke="#1e3a8a" strokeWidth="2.5" strokeLinecap="round" />
          </svg>
        )}
      </BillingActionDialog>
    )
  }
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      tone="emerald"
      icon={ClipboardCheck}
      title={i('title', { wo: wo.wo })}
      cancelLabel={t('common.close')}
      focusCancel
      confirmLabel={i(inspected ? 'unapprove' : 'approve')}
      confirmIcon={inspected ? SquareX : SquareCheck}
      onConfirm={save}
      className="sm:max-w-3xl"
    >
      <BillingActionSection title={i('approvedDetail')}>
        <dl className="grid grid-cols-2 gap-3">{pair(i('approvedBy'), 'Marisol Quintana')}{pair(i('approvedDate'), `${wo.date} ${wo.time}`)}</dl>
      </BillingActionSection>
      <BillingActionSection title={i('internalDetail')}>
        <dl className="grid grid-cols-2 gap-3">{pair(i('internalBy'), 'Devin Hartwell')}{pair(t('workOrders.log.date'), `${wo.date} 09:20 AM`)}</dl>
      </BillingActionSection>
      <BillingActionSection title={i('history')}>
        <SimpleTable
          tableId="work-orders-mock-inspections"
          flex="status"
          rows={[
            ...(inspected ? [{ id: 2, by: 'Marisol Quintana', date: `${wo.date} 10:05 AM`, status: i('finalApproved'), note: '' }] : []),
            { id: 1, by: 'Marisol Quintana', date: `${wo.date} 09:40 AM`, status: i('finalUnapproved'), note: 'Streaks on the rear glass' },
          ]}
          columns={[
            { id: 'by', title: i('inspectedBy'), size: 130, cell: (r) => r.by },
            { id: 'date', title: t('workOrders.log.date'), size: 150, cell: (r) => r.date },
            {
              id: 'status',
              title: t('workOrders.columns.status'),
              size: 150,
              cell: (r) => (
                <>
                  {r.status}
                  {r.note ? <span className="block text-xs text-muted-foreground">{r.note}</span> : null}
                </>
              ),
            },
            { id: 'signature', title: i('signature'), size: 150, cell: () => <Button type="button" variant="outline" size="sm" onClick={() => setExtra('signature')}>{i('viewSignature')}</Button> },
            {
              id: 'location',
              title: i('location'),
              size: 85,
              cell: () => (
                <Button type="button" variant="outline" size="icon" className="size-8" aria-label={i('location')} onClick={() => setExtra('location')}><MapPin /></Button>
              ),
            },
          ]}
        />
      </BillingActionSection>
      {!inspected ? (
        <Field label={i('inspectedBy')} required hint={i('inspectedByHint')} error={error}>
          <SearchableCombobox
            value={contact}
            onChange={(next) => {
              setContact(next)
              setError(null)
            }}
            searchTerm={term}
            onSearchTermChange={setTerm}
            items={options}
            serverSideSearch
            getItemKey={(o) => o.id}
            getItemLabel={(o) => o.label}
            placeholder={i('inspectedBy')}
            searchPlaceholder={i('inspectedBy')}
            showFooterHint={false}
            compact
          />
        </Field>
      ) : null}
    </BillingActionDialog>
  )
}

function FieldDialog({ wo, field, close }: { wo: MockWo; field: 'ro' | 'po' | 'stock'; close: Close }) {
  const { t } = useTranslation()
  const [value, setValue] = React.useState(wo[field])
  const [error, setError] = React.useState<string | null>(null)
  const required = field === 'ro' ? wo.roRequired : field === 'po' ? wo.poRequired : false
  const label = t(`workOrders.columns.${field}`)
  const ref = React.useRef<HTMLInputElement>(null)
  const save = () => {
    if (required && !value.trim()) {
      setError(t('workOrders.field.required'))
      ref.current?.focus()
      return
    }
    toast.success(t('workOrders.field.saved'))
    close()
  }
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      icon={Pencil}
      title={t(`workOrders.field.${{ ro: 'titleRo', po: 'titlePo', stock: 'titleStock' }[field]}`, { wo: wo.wo })}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('common.save')}
      confirmIcon={Save}
      onConfirm={save}
    >
      <form
        noValidate
        onSubmit={(e) => {
          e.preventDefault()
          save()
        }}
      >
        <Field id="wo-field-value" label={label} required={required} hint={field === 'stock' ? t('workOrders.field.stockHint') : undefined} error={error}>
          <Input
            ref={ref}
            id="wo-field-value"
            maxLength={16}
            value={value}
            onChange={(e) => {
              setValue(field === 'stock' ? e.target.value.toUpperCase() : e.target.value)
              setError(null)
            }}
            aria-invalid={error ? true : undefined}
          />
        </Field>
      </form>
    </BillingActionDialog>
  )
}

/** El aviso de una lista de carteles que se abre en un cuadro: recordatorios y repeticiones. */
export function NoticeDialog({ title, rows, close }: { title: string; rows: { id: number; car: string; wo: string; date: string; service: string }[]; close: Close }) {
  const { t } = useTranslation()
  return (
    <BillingActionDialog open onOpenChange={(open) => !open && close()} tone="amber" icon={History} title={title} cancelLabel={t('common.close')} className="sm:max-w-2xl">
      <SimpleTable
        tableId="work-orders-mock-notice"
        flex="service"
        rows={rows}
        columns={[
          ...(rows.some((r) => r.car)
            ? [
                { id: 'car', title: t('workOrders.notices.car'), size: 190, cell: (r: (typeof rows)[number]) => r.car },
                { id: 'wo', title: t('workOrders.columns.wo'), size: 95, cell: (r: (typeof rows)[number]) => r.wo },
                { id: 'date', title: t('workOrders.columns.date'), size: 95, cell: (r: (typeof rows)[number]) => r.date },
              ]
            : []),
          { id: 'service', title: t('workOrders.notices.service'), size: 150, cell: (r) => r.service },
        ]}
      />
    </BillingActionDialog>
  )
}
