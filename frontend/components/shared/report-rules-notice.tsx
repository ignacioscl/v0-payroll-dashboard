'use client'

import { Info } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { Messages } from '@/lib/i18n/messages/schema'

type ReportRulesScreen = keyof Messages['reportRules']

/** How many items each notice has (keys `itemN` in the catalogs). */
const ITEM_COUNT: Record<ReportRulesScreen, number> = {
  billing: 6,
  collections: 2,
  // item3 = Payroll deduction (plans/plan-expense-payroll-descuento, P4).
  payroll: 3,
  productionVsGoal: 5,
  invoices: 2,
  // item5 = Qty and Vehicles of the services (D4 of plans/plan-income-by-dealer-por-servicio).
  incomeByDealer: 5,
  // item4 = By service of each dealer (D7b of plans/plan-wtc-by-service-tinteros); item5 = «By pay period»
  // (plans/plan-monthly-closing-quincena).
  monthlyClosing: 5,
  // One line per column of Window Tint Closing (D5 of plans/plan-reporte-tint); item8 = «By pay period».
  tintClosing: 8,
  // Lines 1–7 (27/10) and 8, the snapshot (P5, 28/10) of plans/plan-reporte-javier §2.
  openInvoices: 8,
  // The comparison of a snapshot with today (P5).
  openInvoicesCompare: 4,
  // WO to be Billed (plans/plan-wo-to-be-billed-v0, T9): qué WO entran, Price, Include Zero Value y Completed.
  woToBeBilled: 4,
  // Work Orders (plans/plan-wo-v0-e0-preparacion): qué WO entran, con qué fecha y el Total. Textos a aprobar con la maqueta.
  workOrders: 4,
  // Reconciliations (plans/plan-reconciliations-v0, §6): qué cuenta como pagado, el Total, borrados y parciales;
  // item5 = «Hide $0 invoices» de Open invoices (D4 de plans/plan-reconciliations-ocultar-invoices-en-cero).
  reconciliations: 5,
}

/**
 * «What this screen counts» notice (T2.1 of plans/plan-totales-income-centavos/PLAN.md): one line
 * with the info icon and the title; a click opens the list in a popover, like the help of the KPI
 * cards (plans/plan-demo-prime-piecework-avisos §7.2). Texts from `reportRules.<screen>.title` /
 * `.itemN`, approved word by word (C1–C6); they are not changed without Ignacio's OK.
 */
export function ReportRulesNotice({ screen }: { screen: ReportRulesScreen }) {
  const { t } = useTranslation()
  const items = Array.from({ length: ITEM_COUNT[screen] }, (_, i) => `item${i + 1}`)
  const title = t(`reportRules.${screen}.title`)
  return (
    <div>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex min-w-0 max-w-full cursor-pointer items-start gap-1.5 rounded text-left text-sm font-medium text-sky-700 transition-colors hover:text-sky-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary/40"
          >
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
            <span className="min-w-0">{title}</span>
          </button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-96 max-w-[calc(100vw-2rem)] text-foreground/80">
          <p className="mb-1 text-sm font-semibold text-foreground">{title}</p>
          <ul className="list-disc space-y-0.5 pl-4 text-sm">
            {items.map((k) => (
              <li key={k}>{t(`reportRules.${screen}.${k}`)}</li>
            ))}
          </ul>
        </PopoverContent>
      </Popover>
    </div>
  )
}
