'use client'

import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { Eye, MessageSquareText } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { SimpleTable, WoLoadState, WoWindow } from '@/components/work-orders/wo-ui'
import { useSrsApiRequest } from '@/lib/hooks/use-srs-api-request'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'
import { WO_SURVEYS_PHP_PATH, openWoSurveyResponse, parseWoSurveys, type WoSurvey } from '@/lib/work-orders/wo-surveys'

/**
 * Las encuestas de una WO (plans/plan-wo-v0-e1-lista, T9; D-J y §16 M6). Todo lo de encuestas está acá y en
 * `lib/work-orders/wo-surveys.ts`: el pedido a PHP (por el proxy común, con el mismo cliente que Print WO), el hook y la
 * ventana.
 *
 * **El PHP todavía no existe** (`php/api/payroll/wo-surveys.php`, T4 del plan): hasta que esté, la ventana muestra el
 * texto de error.
 */

/** El pedido de las encuestas de una WO (contestadas o ignoradas), con su enlace firmado. */
export function useWoSurveysRequest() {
  const apiRequest = useSrsApiRequest<{ idInvoice: number }, undefined, unknown>(WO_SURVEYS_PHP_PATH)
  // `useSrsApiRequest` devuelve un objeto nuevo en cada render: se lee de un ref para que la función sea estable.
  const apiRef = React.useRef(apiRequest)
  React.useEffect(() => {
    apiRef.current = apiRequest
  })
  return React.useCallback(async (idInvoice: number): Promise<WoSurvey[]> => parseWoSurveys(await apiRef.current.post({ idInvoice })), [])
}

/** Las encuestas de una WO: se piden al abrir, siempre de nuevo (los enlaces firmados no se guardan). */
export function useWoSurveys(idInvoice: number) {
  const request = useWoSurveysRequest()
  return useQuery({
    queryKey: ['srs-work-orders-surveys', idInvoice],
    queryFn: () => request(idInvoice),
    gcTime: 0,
    retry: false,
  })
}

/**
 * Con **una sola** encuesta se abre directo su respuesta en otra pestaña y la ventana se cierra; con varias, la lista
 * con Date, Author y «View», como en la maqueta.
 */
export function WoSurveysDialog({ row, onClose }: { row: Pick<WorkOrderRow, 'id' | 'fullNro'>; onClose: () => void }) {
  const { t } = useTranslation()
  const { data, isPending, isError } = useWoSurveys(row.id)
  const single = data?.length === 1 ? data[0] : null

  const opened = React.useRef(false)
  React.useEffect(() => {
    if (!single || opened.current) return
    opened.current = true
    openWoSurveyResponse(single.token)
    onClose()
  }, [single, onClose])

  const rows = React.useMemo(() => (data ?? []).map((s, i) => ({ id: i, ...s })), [data])
  return (
    <WoWindow icon={MessageSquareText} title={t('workOrders.media.surveysTitle', { wo: row.fullNro })} onClose={onClose}>
      <WoLoadState loading={isPending || single !== null} failed={isError} empty={rows.length === 0} emptyText={t('workOrders.media.surveysEmpty')}>
        <SimpleTable
          tableId="work-orders-surveys"
          flex="author"
          rows={rows}
          columns={[
            { id: 'date', title: t('workOrders.log.date'), size: 150, cell: (r) => r.date || '—' },
            { id: 'author', title: t('workOrders.log.author'), size: 140, cell: (r) => r.author || '—' },
            {
              id: 'view',
              title: t('workOrders.columns.actions'),
              size: 90,
              cell: (r) => (
                <Button type="button" variant="outline" size="sm" onClick={() => openWoSurveyResponse(r.token)}>
                  <Eye />
                  {t('workOrders.media.surveyView')}
                </Button>
              ),
            },
          ]}
        />
      </WoLoadState>
    </WoWindow>
  )
}
