'use client'

import * as React from 'react'
import { AlertTriangle, BellRing, Repeat, UserPlus } from 'lucide-react'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { WoRemindersDialog } from '@/components/work-orders/wo-reminders-dialog'
import { WoRepetitionsDialog } from '@/components/work-orders/wo-repetitions-dialog'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrdersNotices } from '@/lib/srs-work-orders-api'
import { cn } from '@/lib/utils'
import { woReminderKey, woReminderView } from '@/lib/work-orders/wo-notices'

const CHIP = 'h-7 gap-1.5 px-2 text-xs'
const NO_HIDDEN: ReadonlySet<string> = new Set()

/**
 * Los avisos de la lista (plans/plan-wo-v0-e1-lista, T10; §7.6), al lado del título como en la maqueta:
 *
 * - **Service Reminders:** hasta tres carteles sueltos (un clic lo oculta); con más de tres, además «Reminders (N)» con
 *   su ventana.
 * - **Campos obligatorios vacíos:** la cuenta sobre las filas cargadas (la hace la pantalla).
 * - **Servicios agregados:** al clic activa o desactiva el filtro «solo esas WO»; activo, va en negrita.
 * - **Repeticiones:** el botón que parpadea y su ventana.
 *
 * Lo oculto y las ventanas viven acá: el refresco de la lista cambia los datos y no los toca.
 */
export function WoNotices({
  notices,
  requiredEmpty,
  onlyAdded,
  onToggleAdded,
}: {
  notices: WorkOrdersNotices | undefined
  requiredEmpty: number
  onlyAdded: boolean
  onToggleAdded: () => void
}) {
  const { t } = useTranslation()
  const n = (key: 'requiredEmpty' | 'servicesAdded' | 'reminder' | 'viewReminders' | 'repetition', params?: Record<string, string | number>) =>
    t(`workOrders.notices.${key}`, params)
  const [hidden, setHidden] = React.useState<ReadonlySet<string>>(NO_HIDDEN)
  const [open, setOpen] = React.useState<'reminders' | 'repetitions' | null>(null)

  const reminders = React.useMemo(() => woReminderView(notices?.reminders ?? [], hidden), [notices, hidden])
  const repetitions = notices?.repetitions ?? []
  const added = notices?.servicesAdded ?? 0
  // Con el filtro puesto el botón queda a la vista aunque la cuenta baje a cero: si no, no habría cómo sacarlo.
  const showAdded = added > 0 || onlyAdded

  return (
    <>
      {reminders.banners.map((r) => {
        const key = woReminderKey(r)
        return (
          <Button
            key={key}
            type="button"
            variant="outline"
            size="sm"
            data-testid="wo-reminder"
            className={cn(CHIP, 'h-auto min-h-7 whitespace-normal border-destructive/40 py-1 text-left text-destructive hover:text-destructive')}
            onClick={() => setHidden((prev) => new Set(prev).add(key))}
          >
            <BellRing className="size-3.5 shrink-0" />
            {n('reminder', { service: r.name })}
          </Button>
        )
      })}
      {reminders.showAllButton ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn(CHIP, 'border-destructive/40 text-destructive hover:text-destructive')}
          onClick={() => setOpen('reminders')}
        >
          <BellRing className="size-3.5" />
          {n('viewReminders', { n: reminders.all.length })}
        </Button>
      ) : null}
      {requiredEmpty > 0 ? (
        <Badge data-testid="wo-required-empty" variant="outline" className="h-7 gap-1.5 border-amber-500/40 bg-amber-500/10 px-2 text-xs text-amber-800">
          <AlertTriangle className="size-3.5" />
          {n('requiredEmpty', { n: requiredEmpty })}
        </Badge>
      ) : null}
      {showAdded ? (
        <Button
          type="button"
          variant={onlyAdded ? 'default' : 'outline'}
          size="sm"
          data-testid="wo-services-added"
          className={cn(CHIP, onlyAdded && 'font-bold')}
          aria-pressed={onlyAdded}
          onClick={onToggleAdded}
        >
          <UserPlus className="size-3.5" />
          {n('servicesAdded', { n: added })}
        </Button>
      ) : null}
      {repetitions.length > 0 ? (
        <Button type="button" variant="outline" size="sm" data-testid="wo-repetitions" className={cn(CHIP, 'animate-pulse')} onClick={() => setOpen('repetitions')}>
          <Repeat className="size-3.5" />
          {n('repetition', { n: repetitions.length })}
        </Button>
      ) : null}
      {open === 'reminders' ? <WoRemindersDialog reminders={reminders.all} onClose={() => setOpen(null)} /> : null}
      {open === 'repetitions' ? <WoRepetitionsDialog repetitions={repetitions} onClose={() => setOpen(null)} /> : null}
    </>
  )
}
