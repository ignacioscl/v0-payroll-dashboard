import { notFound } from 'next/navigation'

/**
 * Maqueta de Work Orders (plans/plan-wo-v0-e0-preparacion, T3). Existe solo en desarrollo: en un build la condición es
 * fija, así que las pantallas y sus datos de ejemplo no se compilan y la dirección da «Page not found».
 */
export default async function WorkOrdersMockLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV === 'development') {
    const { MockFrame } = await import('./mock-frame')
    return <MockFrame>{children}</MockFrame>
  } else {
    notFound()
  }
}
