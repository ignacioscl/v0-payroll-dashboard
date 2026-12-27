/** Las horas de una ponchada (`tew` = `TTK_EMPLOYEE_WORK`), menos el break. */
export const TTK_PUNCH_HOURS_SQL =
  'TTK_CALCULATE_TIME_DAY(1, tew.punch_out, tew.punch_in, tew.break_end, tew.break_start, 1)'

/**
 * Lo que vale una ponchada para el dealer: horas × su tarifa. `NULL` si falta la tarifa. La usan «Add TTK» y Reactivate
 * invoice. PAREJA de `InvoiceStatementDeletedDao::$PUNCH_AMOUNT_SQL` (PHP), que guarda este importe al eliminar una invoice:
 * si una cambia, cambia la otra, o toda ponchada saldría como modificada.
 */
export const TTK_PUNCH_AMOUNT_SQL = `ROUND(${TTK_PUNCH_HOURS_SQL} * TTK_GET_DEALER_PAYROLL(tew.id_author, tew.id_dealer), 2)`
