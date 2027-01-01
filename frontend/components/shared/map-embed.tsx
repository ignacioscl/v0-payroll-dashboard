import { mapEmbedUrl } from '@/lib/maps/map-embed-url'
import { cn } from '@/lib/utils'

/** Mapa satelital de Google con un marcador en el punto (plans/plan-wo-v0-e0-preparacion, T8). */
export function MapEmbed({ lat, lng, title, className }: { lat: number; lng: number; title: string; className?: string }) {
  const src = mapEmbedUrl(lat, lng)
  if (!src) return null
  return (
    <iframe
      src={src}
      title={title}
      loading="lazy"
      referrerPolicy="strict-origin-when-cross-origin"
      className={cn('h-[min(50dvh,22rem)] w-full rounded-lg border border-border bg-muted', className)}
    />
  )
}
