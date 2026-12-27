import { notFound } from 'next/navigation'

/** Maqueta de Work Orders: solo en desarrollo (ver `work-orders-mock/layout.tsx`). */
export default async function WorkOrdersMockPage() {
  if (process.env.NODE_ENV === 'development') {
    const { WorkOrdersMock } = await import('./mock-screen')
    return <WorkOrdersMock />
  } else {
    notFound()
  }
}
