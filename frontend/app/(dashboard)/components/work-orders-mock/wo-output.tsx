'use client'

import * as React from 'react'
import { Download, FileSpreadsheet, Inbox, Mail, Printer } from 'lucide-react'
import { toast } from 'sonner'

import { BillingActionDialog, BillingActionSection, BillingOptionTile } from '@/components/billing/billing-action-dialog'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { useTranslation } from '@/lib/i18n/locale-context'

import type { MockWo } from './sample-data'
import { Field } from './ui'

type Way = 'print' | 'email' | 'queue'
type Mail = { to: string; queue: string; file: string; subject: string; message: string; replyTo: string }

/** Los campos del mail o de la cola: los mismos para los PDF y para el Excel. */
function MailFields({ way, value, onChange, errors }: { way: Way; value: Mail; onChange: (next: Mail) => void; errors: { to?: string; queue?: string } }) {
  const { t } = useTranslation()
  const o = (key: string) => t(`workOrders.output.${key}`)
  const input = (key: keyof Mail, label: string, extra: { required?: boolean; hint?: string; error?: string } = {}) => (
    <Field id={`wo-mail-${key}`} label={o(label)} required={extra.required} hint={extra.hint} error={extra.error}>
      <Input
        id={`wo-mail-${key}`}
        value={value[key]}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        aria-invalid={extra.error ? true : undefined}
      />
    </Field>
  )
  const last = ['karen.holloway@example.com', 'office@example.com']
  return (
    <div className="space-y-3 border-t border-border/60 pt-4">
      {input('to', 'emailTo', { required: true, hint: o('emailToHint'), error: errors.to })}
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        {o('lastEmails')}
        {last.map((mail) => (
          <button
            key={mail}
            type="button"
            className="cursor-pointer rounded-full border border-border bg-background px-2.5 py-1 text-[11px] font-medium text-foreground hover:bg-muted"
            onClick={() => onChange({ ...value, to: value.to.trim() ? `${value.to.trim()}, ${mail}` : mail })}
          >
            {mail}
          </button>
        ))}
      </div>
      {way === 'queue' ? input('queue', 'queueName', { required: true, error: errors.queue }) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        {input('file', 'fileName')}
        {input('replyTo', 'replyTo')}
      </div>
      {input('subject', 'subject')}
      <Field id="wo-mail-message" label={o('message')}>
        <Textarea id="wo-mail-message" rows={3} value={value.message} onChange={(e) => onChange({ ...value, message: e.target.value })} />
      </Field>
    </div>
  )
}

function useMail(way: Way) {
  const { t } = useTranslation()
  const [mail, setMail] = React.useState<Mail>({
    to: '', queue: '', file: '', subject: '', message: t('workOrders.output.messageDefault'), replyTo: '',
  })
  const [errors, setErrors] = React.useState<{ to?: string; queue?: string }>({})
  const check = () => {
    if (way === 'print') return true
    const next = {
      ...(mail.to.includes('@') ? {} : { to: t('workOrders.output.emailToRequired') }),
      ...(way === 'queue' && !mail.queue.trim() ? { queue: t('workOrders.output.queueNameRequired') } : {}),
    }
    setErrors(next)
    const first = next.to ? 'to' : next.queue ? 'queue' : null
    if (first) document.getElementById(`wo-mail-${first}`)?.focus()
    return !first
  }
  const fields = way === 'print' ? null : (
    <MailFields
      way={way}
      value={mail}
      errors={errors}
      onChange={(next) => {
        setMail(next)
        setErrors({})
      }}
    />
  )
  return { check, fields }
}

const DOCUMENTS = [
  { key: 'workOrder', hint: 'workOrderHint' },
  { key: 'list', hint: 'listHint' },
  { key: 'receiving', hint: 'receivingHint' },
  { key: 'envelope', hint: 'labelHint', printOnly: true },
  { key: 'key', hint: 'labelHint', printOnly: true },
]

export function PrintDialog({ wos, close }: { wos: MockWo[]; close: () => void }) {
  const { t } = useTranslation()
  const o = (key: string, params?: Record<string, string | number>) => t(`workOrders.output.${key}`, params)
  const [way, setWay] = React.useState<Way>('print')
  const [document_, setDocument] = React.useState('workOrder')
  const mail = useMail(way)
  const manyDealers = new Set(wos.map((w) => w.dealerId)).size > 1
  const pickWay = (next: Way) => {
    setWay(next)
    // Las etiquetas solo se imprimen.
    if (next !== 'print' && DOCUMENTS.find((d) => d.key === document_)?.printOnly) setDocument('workOrder')
  }
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      icon={Printer}
      title={o('title')}
      subtitle={wos.length === 1 ? `WO# ${wos[0].wo}` : o('selected', { n: wos.length })}
      cancelLabel={t('common.cancel')}
      confirmLabel={o(way)}
      confirmIcon={{ print: Printer, email: Mail, queue: Inbox }[way]}
      confirmDisabled={wos.length === 0 || (manyDealers && document_ !== 'workOrder')}
      onConfirm={() => {
        if (!mail.check()) return
        toast.success(o({ print: 'printed', email: 'sent', queue: 'queued' }[way]))
        close()
      }}
      className="sm:max-w-xl"
    >
      {wos.length === 0 ? (
        <Alert><AlertDescription>{o('none')}</AlertDescription></Alert>
      ) : (
        <>
          <BillingActionSection title={o('how')}>
            <div className="grid gap-1.5 sm:grid-cols-3">
              <BillingOptionTile selected={way === 'print'} onSelect={() => pickWay('print')} title={o('print')} icon={Printer} />
              <BillingOptionTile selected={way === 'email'} onSelect={() => pickWay('email')} title={o('email')} icon={Mail} />
              <BillingOptionTile selected={way === 'queue'} onSelect={() => pickWay('queue')} title={o('queue')} icon={Inbox} />
            </div>
          </BillingActionSection>
          <BillingActionSection title={o('document')}>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {DOCUMENTS.map((d) => (
                <BillingOptionTile
                  key={d.key}
                  selected={document_ === d.key}
                  onSelect={() => setDocument(d.key)}
                  title={o(d.key)}
                  description={o(d.hint)}
                  disabled={(d.printOnly && way !== 'print') || (manyDealers && d.key !== 'workOrder')}
                />
              ))}
            </div>
          </BillingActionSection>
          {mail.fields}
        </>
      )}
    </BillingActionDialog>
  )
}

export function ExcelDialog({ wos, close }: { wos: MockWo[]; close: () => void }) {
  const { t } = useTranslation()
  const [way, setWay] = React.useState<Way>('print')
  const mail = useMail(way)
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      tone="emerald"
      icon={FileSpreadsheet}
      title={t('workOrders.excel.title')}
      subtitle={wos.length > 0 ? t('workOrders.excel.hintSelected', { n: wos.length }) : t('workOrders.excel.hint')}
      cancelLabel={t('common.cancel')}
      confirmLabel={way === 'print' ? t('workOrders.excel.download') : t(`workOrders.output.${way}`)}
      confirmIcon={{ print: Download, email: Mail, queue: Inbox }[way]}
      onConfirm={() => {
        if (!mail.check()) return
        toast.success(way === 'print' ? t('workOrders.excel.done') : t(`workOrders.output.${way === 'email' ? 'sent' : 'queued'}`))
        close()
      }}
      className="sm:max-w-xl"
    >
      <BillingActionSection title={t('workOrders.output.how')}>
        <div className="grid gap-1.5 sm:grid-cols-3">
          <BillingOptionTile selected={way === 'print'} onSelect={() => setWay('print')} title={t('workOrders.excel.download')} icon={Download} />
          <BillingOptionTile selected={way === 'email'} onSelect={() => setWay('email')} title={t('workOrders.output.email')} icon={Mail} />
          <BillingOptionTile selected={way === 'queue'} onSelect={() => setWay('queue')} title={t('workOrders.output.queue')} icon={Inbox} />
        </div>
      </BillingActionSection>
      {mail.fields}
    </BillingActionDialog>
  )
}
