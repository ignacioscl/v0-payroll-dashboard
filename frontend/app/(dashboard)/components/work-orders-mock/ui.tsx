'use client'

import * as React from 'react'

import { EmployeeCombobox, EmployeePhoto } from '@/components/ttk/employee-combobox'
import { Button } from '@/components/ui/button'
import { FieldMessage } from '@/components/ui/form'
import { Label } from '@/components/ui/label'
import { useTranslation } from '@/lib/i18n/locale-context'
import { X } from 'lucide-react'

import { EMPLOYEES, WO_STATUSES, type WoStatus } from './sample-data'

/** La tabla chica es la de la pantalla real (una sola copia): la maqueta la usa desde acá. */
export { SimpleTable, type SimpleColumn } from '@/components/work-orders/wo-ui'

/** Rótulo, asterisco rojo si es obligatorio, el campo y su error. */
export function Field({
  id,
  label,
  required,
  hint,
  error,
  className,
  children,
}: {
  id?: string
  label: string
  required?: boolean
  hint?: string
  error?: string | null
  className?: string
  children: React.ReactNode
}) {
  const { t } = useTranslation()
  return (
    <div className={className ?? 'min-w-0 space-y-1.5'}>
      <Label htmlFor={id}>
        {label}
        {required ? (
          <span className="-ml-1 text-destructive">
            <span aria-hidden="true">*</span>
            <span className="sr-only">{t('common.required')}</span>
          </span>
        ) : null}
      </Label>
      {children}
      {hint ? <p className="text-[11px] text-muted-foreground">{hint}</p> : null}
      {error ? <FieldMessage message={error} /> : null}
    </div>
  )
}

export function StatusLabel({ status }: { status: WoStatus }) {
  const { t } = useTranslation()
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <span
        className="inline-block size-3 shrink-0 rounded-full border border-border/60"
        style={{ backgroundColor: WO_STATUSES.find((s) => s.key === status)?.color }}
        aria-hidden
      />
      {t(`workOrders.status.${status}`)}
    </span>
  )
}

/** Varios empleados: el combo común con foto, y los elegidos debajo. */
export function EmployeesField({ value, onChange }: { value: number[]; onChange: (ids: number[]) => void }) {
  const { t } = useTranslation()
  const [term, setTerm] = React.useState('')
  const free = EMPLOYEES.filter((e) => !value.includes(e.id) && e.nombre.toLowerCase().includes(term.trim().toLowerCase()))
  return (
    <div className="space-y-2">
      <EmployeeCombobox
        value={null}
        onChange={(e) => {
          if (e) onChange([...value, e.id])
          setTerm('')
        }}
        searchTerm={term}
        onSearchTermChange={setTerm}
        employees={free}
        minSearchChars={0}
        placeholder={t('workOrders.statusDialog.addEmployee')}
        compact
      />
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {EMPLOYEES.filter((e) => value.includes(e.id)).map((e) => (
            <li key={e.id} className="flex items-center gap-2 rounded-md border border-border bg-card px-2 py-1 text-xs">
              <EmployeePhoto employee={e} size="xs" />
              {e.nombre}
              <Button type="button" variant="ghost" size="icon" className="size-6" onClick={() => onChange(value.filter((id) => id !== e.id))}>
                <X className="size-3" />
                <span className="sr-only">{t('common.clear')}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
