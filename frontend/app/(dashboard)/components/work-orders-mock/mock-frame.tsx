'use client'

import * as React from 'react'
import { FilePlus2 } from 'lucide-react'

import { HeaderActions } from '@/components/layout/header-actions'
import { SegmentedControl } from '@/components/shared/segmented-control'
import { Button } from '@/components/ui/button'
import { useFilters } from '@/lib/filter-context'
import { useTranslation } from '@/lib/i18n/locale-context'

import { NewWoDialog } from './new-wo-dialog'
import { DEALERS, HEADER_SAMPLE } from './sample-data'
import { WoDialogs, type WoDialog } from './wo-dialogs'

type View = 'provider' | 'dealer' | 'withoutCreate'
type Open = (dialog: NonNullable<WoDialog>) => void
const MockContext = React.createContext<{ view: View; open: Open }>({ view: 'provider', open: () => undefined })
export const useMock = () => React.useContext(MockContext)

/**
 * Lo común de las tres pantallas de la maqueta: los dealers y distritos de ejemplo en la barra, «New Work Order», los
 * cuadros y con quién se mira. No pide ni guarda nada.
 */
export function MockFrame({ children }: { children: React.ReactNode }) {
  const { t } = useTranslation()
  const { filtersHydrated, selectedDealers, setSelectedDealers, setHeaderSample, enterWorkOrders, leaveWorkOrders } = useFilters()
  const [view, setView] = React.useState<View>('provider')
  const [dialog, setDialog] = React.useState<WoDialog>(null)
  const [creating, setCreating] = React.useState(false)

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

  const value = React.useMemo(() => ({ view, open: setDialog }), [view])
  return (
    <MockContext.Provider value={value}>
      <HeaderActions>
        <Button type="button" size="sm" className="h-9 shrink-0 gap-1.5" aria-label={t('workOrders.newWo.button')} onClick={() => setCreating(true)}>
          <FilePlus2 className="h-4 w-4" />
          <span className="hidden sm:inline">{t('workOrders.newWo.button')}</span>
        </Button>
      </HeaderActions>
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
        className="fixed right-4 bottom-4 z-(--z-sticky) hidden shadow-lg md:inline-flex"
      />
      {children}
      {creating ? (
        <NewWoDialog
          close={() => setCreating(false)}
          onFound={(car) => {
            setCreating(false)
            setDialog({ kind: 'form', wo: null, car })
          }}
        />
      ) : null}
      <WoDialogs dialog={dialog} close={() => setDialog(null)} dealerSide={view === 'dealer'} canCreate={view !== 'withoutCreate'} />
    </MockContext.Provider>
  )
}
