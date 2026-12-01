/**
 * «Open invoices» de Reconciliations lee `INVOICE_STATEMENT_PAY_STATUS` solo con `PAY_STATUS_READERS_ENABLED=true`
 * (plans/plan-reconciliations-v0, §7.7). Se prende recién con la cola del job en 0 y el control de §11.7 en 0; apagada,
 * la lista usa las funciones de hoy, que están siempre al día. La tabla se escribe igual con la variable apagada.
 */
export function payStatusReadersEnabled(): boolean {
  return process.env.PAY_STATUS_READERS_ENABLED === 'true'
}
