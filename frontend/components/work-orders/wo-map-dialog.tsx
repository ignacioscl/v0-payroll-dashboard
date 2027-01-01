'use client'

import { MapPin } from 'lucide-react'

import { MapEmbed } from '@/components/shared/map-embed'
import { WoWindow } from '@/components/work-orders/wo-ui'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { WorkOrderRow } from '@/lib/srs-work-orders-api'

/**
 * Los dos mapas de una WO (plans/plan-wo-v0-e1-lista, T9; M §2.1 n.º 33), con el mapa incrustado común: dónde se creó la
 * WO (`lat` / `lng` de la WO) y dónde está el auto (`carLat` / `carLng`). No piden nada: las coordenadas viajan en la
 * fila. Sin coordenadas no se abre (el ícono tampoco se dibuja).
 */
export function WoMapDialog({
  kind,
  row,
  onClose,
}: {
  kind: 'woMap' | 'carMap'
  row: Pick<WorkOrderRow, 'fullNro' | 'vin' | 'lat' | 'lng' | 'carLat' | 'carLng'>
  onClose: () => void
}) {
  const { t } = useTranslation()
  const lat = kind === 'woMap' ? row.lat : row.carLat
  const lng = kind === 'woMap' ? row.lng : row.carLng
  if (lat === null || lng === null) return null
  const title = kind === 'woMap' ? t('workOrders.media.woMapTitle', { wo: row.fullNro }) : t('workOrders.media.carMapTitle', { vin: row.vin })
  return (
    <WoWindow icon={MapPin} title={title} onClose={onClose}>
      <MapEmbed lat={lat} lng={lng} title={title} />
    </WoWindow>
  )
}
