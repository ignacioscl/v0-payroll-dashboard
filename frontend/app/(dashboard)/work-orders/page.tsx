import { WorkOrdersScreen } from '@/components/work-orders/work-orders-screen'

/**
 * Work Orders, la lista (plans/plan-wo-v0-e1-lista). El marco (menú y barra) es el del `layout.tsx` del panel; la página
 * no espera ningún dato: pinta y cada parte muestra su esqueleto. Quién entra lo decide `getScreenAccess`
 * (`lib/navigation.ts`, solo el Admin General) y, en cada pedido, el Nest.
 */
export default function WorkOrdersPage() {
  return <WorkOrdersScreen />
}
