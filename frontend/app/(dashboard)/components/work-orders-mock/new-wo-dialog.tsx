'use client'

import * as React from 'react'
import { ArrowRight, FilePlus2 } from 'lucide-react'

import { BillingActionDialog } from '@/components/billing/billing-action-dialog'
import { Input } from '@/components/ui/input'
import { useTranslation } from '@/lib/i18n/locale-context'

import { WORK_ORDERS, type MockWo } from './sample-data'
import { Field } from './ui'

const VIN_LENGTHS = [8, 17]

/** «New Work Order»: pide el VIN o el stock y abre la WO de ese auto. */
export function NewWoDialog({ close, onFound }: { close: () => void; onFound: (car: MockWo) => void }) {
  const { t } = useTranslation()
  const [vin, setVin] = React.useState('')
  const [stock, setStock] = React.useState('')
  const [error, setError] = React.useState<string | null>(null)
  const vinRef = React.useRef<HTMLInputElement>(null)
  const submit = () => {
    if (!stock.trim() && !VIN_LENGTHS.includes(vin.trim().length)) {
      setError(t('workOrders.newWo.invalid'))
      vinRef.current?.focus()
      return
    }
    const found = WORK_ORDERS.find((w) => w.vin === vin.trim() || (stock.trim() !== '' && w.stock === stock.trim()))
    onFound(found ?? { ...WORK_ORDERS[1], vin: vin.trim() || WORK_ORDERS[1].vin })
  }
  return (
    <BillingActionDialog
      open
      onOpenChange={(open) => !open && close()}
      icon={FilePlus2}
      title={t('workOrders.newWo.button')}
      subtitle={t('workOrders.newWo.hint')}
      cancelLabel={t('common.cancel')}
      confirmLabel={t('workOrders.newWo.continue')}
      confirmIcon={ArrowRight}
      onConfirm={submit}
      className="sm:max-w-md"
    >
      <form
        noValidate
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          submit()
        }}
      >
        <Field id="wo-new-vin" label={t('workOrders.newWo.vin')} error={error}>
          <Input
            ref={vinRef}
            id="wo-new-vin"
            autoFocus
            value={vin}
            maxLength={17}
            aria-invalid={error ? true : undefined}
            onChange={(e) => {
              setVin(e.target.value.toUpperCase())
              setError(null)
            }}
          />
        </Field>
        <Field id="wo-new-stock" label={t('workOrders.newWo.stock')}>
          <Input
            id="wo-new-stock"
            value={stock}
            onChange={(e) => {
              setStock(e.target.value.toUpperCase())
              setError(null)
            }}
          />
        </Field>
        {/* Con dos campos, Enter solo envía si el form tiene un submit. */}
        <button type="submit" className="sr-only" tabIndex={-1} aria-hidden="true" />
      </form>
    </BillingActionDialog>
  )
}
