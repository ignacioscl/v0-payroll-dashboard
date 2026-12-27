import { notFound } from 'next/navigation'

/**
 * Maqueta de Work Orders (plans/plan-wo-v0-e0-preparacion, T3). Existe solo en desarrollo: en un build la condición es
 * fija, así que la pantalla y sus datos de ejemplo no se compilan y la dirección da «Page not found».
 */
export default async function WorkOrdersMockPage() {
  if (process.env.NODE_ENV === 'development') {
    const { WorkOrdersMock } = await import('./mock-screen')
    return <WorkOrdersMock />
  } else {
    notFound()
  }
}
