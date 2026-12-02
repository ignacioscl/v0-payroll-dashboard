'use client'

import * as React from 'react'
import { Lock } from 'lucide-react'

import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/utils'

/**
 * Un switch con su etiqueta y su tooltip, que se puede trabar con candado (por ejemplo, «Hide $0 invoices» mientras se
 * busca). Lo usan los filtros de Invoices y «Open invoices» de Reconciliations (plan ocultar-invoices-en-cero: se movió
 * desde `invoice-filter-deck.tsx` sin cambiar su conducta).
 */
export function LockableSwitchRow({
  id,
  checked,
  onCheckedChange,
  disabled,
  locked,
  label,
  tooltip,
}: {
  id: string
  checked: boolean
  onCheckedChange: (next: boolean) => void
  disabled?: boolean
  locked?: boolean
  label: string
  tooltip: string
}) {
  const frozen = Boolean(disabled || locked)
  const row = (
    <div className={cn('flex items-center gap-3', locked && 'opacity-70')}>
      <Switch
        id={id}
        checked={checked}
        onCheckedChange={onCheckedChange}
        disabled={frozen}
      />
      <Label
        htmlFor={id}
        className={cn('inline-flex items-center gap-1.5 text-sm font-normal', frozen ? 'cursor-not-allowed' : 'cursor-pointer')}
      >
        {locked ? <Lock className="size-3.5 shrink-0" aria-hidden /> : null}
        {label}
      </Label>
    </div>
  )
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex">{row}</span>
      </TooltipTrigger>
      <TooltipContent>{tooltip}</TooltipContent>
    </Tooltip>
  )
}
