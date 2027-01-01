/**
 * Las lecturas de Work Orders además de la lista (plans/plan-wo-v0-e1-lista, §7.1, §7.6 y T3): el SQL de la tabla
 * SERVICES/INVOICES del detalle, del historial de cambios, del combo de contactos y de los tres avisos. SQL crudo sobre la
 * conexión `srs` (lecturas con funciones de la base: la excepción de `typeorm-crud-no-raw-sql.mdc`).
 *
 * **Ningún valor del pedido queda dentro del texto del SQL**: un `?` por valor; las listas de ids, un `?` por elemento.
 * **Toda consulta lleva la empresa de la sesión** (`viewer.idCompany`), salvo las dos que parten de una WO que
 * `assertWoReadable` ya revisó (servicios e historial de esa WO). «Hoy» llega como parámetro (Nueva York, D-E): nunca
 * `CURRENT_DATE` ni `NOW()`.
 *
 * El texto de legacy de cada una está en `plans/plan-wo-v0-e1-lista/hechos/02-detalle-modales-avisos.md` (§1.3, §2.1, §8).
 */
import { sqlMarks } from '../shared/mysql-result'
import { SqlPart, WORK_ORDERS_COUNT_FROM, WORK_ORDERS_FROM, WO_STATUS_IN_TRANSIT, woUserScopePart } from './work-orders-list-sql'
import { WoViewer, woUserScope } from './work-orders-viewer'

/** Tope de filas de legacy para estas lecturas (`Filter::$limit`, `public/php/filters/Filter.php:11`). */
export const WO_READ_LIMIT = 100

/**
 * Tabla SERVICES/INVOICES del detalle. PAREJA: `InvoiceDao::loadServices` (`public/php/dao/InvoiceDao.php:741-780`), con su
 * orden y su tope. De las dos `fecha_create` del SELECT de legacy vale la de la invoice (`INVOICE_STATEMENT`): acá va con
 * nombre propio. El cheque sale del cobro del servicio y, si no tiene, del cobro de la invoice entera.
 */
export function woDetailServicesQuery(idInvoice: number): SqlPart {
  return {
    sql: `SELECT isr.id AS id, isr.id_service_invoice AS id_service, isr.price AS price, isr.qty AS qty, _is.nombre AS name,
                 iss.full_nro AS statement_nro, iss.statement_type AS statement_type, iss.sended AS sended, iss.fecha_create AS statement_date,
                 CASE WHEN b.check_number IS NULL THEN b2.check_number ELSE b.check_number END AS check_number,
                 CASE WHEN b.fecha IS NULL THEN b2.fecha ELSE b.fecha END AS check_date
            FROM INVOICE_SERVICE_REL isr
            INNER JOIN INVOICE_SERVICE _is ON _is.id = isr.id_service_invoice
            INNER JOIN DEPARTMENT d ON d.id = _is.id_department
            LEFT JOIN INVOICE_STATEMENT_INV_REL isir ON isir.id_invoice = isr.id_invoice AND isir.id_invoice_service = isr.id_service_invoice
                 AND IS_INVOICE_ACTIVE(isir.id_statement) = 1
            LEFT JOIN INVOICE_STATEMENT iss ON iss.id = isir.id_statement AND iss.estado = 1
            LEFT JOIN BILLING_WO_REL bwr ON bwr.id_statement_inv_rel = isir.id AND IS_BILLING_ACTIVE(bwr.id_billing) = 1
            LEFT JOIN BILLING b ON b.id = bwr.id_billing AND IS_BILLING_ACTIVE(bwr.id_billing) = 1
            LEFT JOIN BILLING_WO_REL bwr_inv ON bwr_inv.id_statement = isir.id_statement AND IS_BILLING_ACTIVE(bwr_inv.id_billing) = 1
            LEFT JOIN BILLING b2 ON b2.id = bwr_inv.id_billing AND IS_BILLING_ACTIVE(bwr_inv.id_billing) = 1
           WHERE isr.id_invoice = ?
           ORDER BY isr.pos, _is.nombre
           LIMIT ?`,
    params: [idInvoice, WO_READ_LIMIT],
  }
}

/** `LogChangeDao::$KIND_EMPLOYEE_PIECEWORK` y la marca de la migration 039 (`public/php/dao/LogChangeDao.php:13, 42-47`). */
const LOG_KIND_EMPLOYEE_PIECEWORK = 'employee_piecework'
const LOG_MIGRATION_PIECEWORK = '039'

/**
 * Historial de cambios de una WO. PAREJA: `LogChangeDao::load` como lo llama `verLog`
 * (`public/modulos/invoices/api/api.invoice.php:862-898`). Diferencia a propósito (D-H): legacy trae los 100 **primeros**
 * y pierde los últimos; acá van los 100 **más nuevos**, devueltos de viejo a nuevo (con el id como desempate, que legacy
 * no tiene). Sin «Work Orders > View Piecework» no van las filas de piecework por empleado (también fuera del tope).
 */
export function woLogQuery(idInvoice: number, includeEmployeePiecework: boolean): SqlPart {
  const params: unknown[] = [idInvoice]
  let piecework = ''
  if (!includeEmployeePiecework) {
    piecework =
      " AND (log.desc_json IS NULL OR (IFNULL(JSON_VALUE(log.desc_json, '$.kind'), '') <> ?" +
      " AND IFNULL(JSON_VALUE(log.desc_json, '$.migration'), '') <> ?))"
    params.push(LOG_KIND_EMPLOYEE_PIECEWORK, LOG_MIGRATION_PIECEWORK)
  }
  params.push(WO_READ_LIMIT + 1)
  return {
    sql: `SELECT t.id, t.desc_cambio, t.fecha, t.origen, t.author
            FROM (SELECT log.id AS id, log.desc_cambio AS desc_cambio, log.fecha AS fecha, log.origen AS origen, u.nombre AS author
                    FROM LOG_CHANGE log
                    INNER JOIN usuarios u ON u.id_usuario = log.id_autor
                   WHERE log.id_invoice = ?${piecework}
                   ORDER BY log.fecha DESC, log.id DESC
                   LIMIT ?) t
           ORDER BY t.fecha, t.id`,
    params,
  }
}

/** `PHONE.type_contact` (`public/php/pojos/Phone.php:31-46`). */
export const WO_CONTACT_TYPES = { salesperson: 1, technician: 3, advisor: 4 } as const
export type WoContactType = keyof typeof WO_CONTACT_TYPES

/**
 * Combo de Salesperson / Service Advisor / Technician. PAREJA: `public/ajax/json.phones.php` + `PhoneDao::load`
 * (`public/php/dao/PhoneDao.php:15-45, 80-97`): activos (`estado = 1`), del tipo pedido, de los dealers elegidos, **un
 * renglón por nombre**, ordenados por nombre; el texto busca en el nombre y en el teléfono.
 *
 * Diferencias a propósito (§15): `id_dealer_provider = empresa de la sesión` **siempre** (legacy lo saltea cuando no hay
 * texto, y un contacto sin proveedor no sale); los dealers, los permitidos al usuario; y el id de cada nombre se elige
 * acá entre los contactos **de esa empresa y esos dealers** (primero el que tiene mail y teléfono, después el que tiene
 * alguno, después el de menor id), en vez de `GET_ID_PHONE_ID_NOT_REPEAT`, que busca en cualquier proveedor.
 */
export function woContactsQuery(
  viewer: WoViewer,
  filter: { dealerIds: readonly number[]; type: WoContactType; search: string | null; limit: number },
): SqlPart {
  if (filter.dealerIds.length === 0) throw new Error('At least one dealer id is required')
  const params: unknown[] = [WO_CONTACT_TYPES[filter.type], viewer.idCompany, ...filter.dealerIds]
  let extra = ''
  if (woUserScope(viewer) === 'dealers') {
    extra += ' AND RESTRICTION_DEALER_V2(?, p.id_dealer) = 1'
    params.push(viewer.idUsuario)
  }
  if (filter.search !== null && filter.search !== '') {
    extra += ' AND (p.nombre LIKE ? OR p.phone LIKE ?)'
    params.push(`%${filter.search}%`, `%${filter.search}%`)
  }
  params.push(filter.limit + 1)
  return {
    sql: `SELECT p.nombre AS name,
                 CAST(SUBSTRING_INDEX(GROUP_CONCAT(p.id ORDER BY
                        (CASE WHEN COALESCE(p.email, '') <> '' AND COALESCE(p.phone, '') <> '' THEN 0
                              WHEN COALESCE(p.email, '') <> '' OR COALESCE(p.phone, '') <> '' THEN 1 ELSE 2 END), p.id), ',', 1) AS UNSIGNED) AS id
            FROM PHONE p
           WHERE p.estado = 1
             AND p.type_contact = ?
             AND p.id_dealer_provider = ?
             AND p.id_dealer IN (${sqlMarks(filter.dealerIds)})${extra}
           GROUP BY p.nombre
           ORDER BY p.nombre
           LIMIT ?`,
    params,
  }
}

/**
 * Aviso «work orders with services added» (L-120, M-138). PAREJA: `InvoiceService::getCountServiceAdded` +
 * `InvoiceDao::getCountServiceAdded` (`public/php/services/InvoiceService.php:96-107`, `public/php/dao/InvoiceDao.php:1654-1677`),
 * copiada tal cual: mira el dealer del **departamento del servicio**, y de L-048 solo la rama del externo. Diferencias:
 * la empresa es la de la sesión y los dealers van por parámetro (legacy pega el csv del pedido al SQL).
 */
export function woServicesAddedCountQuery(viewer: WoViewer, dealerIds: readonly number[]): SqlPart {
  if (dealerIds.length === 0) throw new Error('At least one dealer id is required')
  const params: unknown[] = []
  let userWhere = ''
  const scope = woUserScope(viewer)
  if (scope === 'services') {
    userWhere =
      ' AND EXISTS (SELECT lis.id FROM INVOICE_SERVICE_REL lis WHERE lis.id_invoice = isr.id_invoice' +
      ' AND ACCESS_SERVICE_USER(?, lis.id_service_invoice, NULL, NULL) = 1)'
    params.push(viewer.idUsuario)
  } else if (scope === 'dealers') {
    userWhere = ' AND RESTRICTION_DEALER_V2(?, dp.id_dealer)'
    params.push(viewer.idUsuario)
  }
  params.push(viewer.idCompany, ...dealerIds)
  return {
    sql: `SELECT COUNT(DISTINCT isr.id_invoice) AS cant
            FROM INVOICE_SERVICE_REL isr
            INNER JOIN INVOICE_SERVICE _is ON _is.id = isr.id_service_invoice AND isr.is_readed = 0 AND isr.id_usuario_add_service IS NOT NULL
            INNER JOIN DEPARTMENT dp ON dp.id = _is.id_department
            INNER JOIN INVOICE i ON i.id = isr.id_invoice AND i.estado = 1
           WHERE 1${userWhere}
             AND (NOT (i.not_show_until_approve = 1 AND i.approved = 0 AND IS_USER_EXTERNAL(i.id_author) = 1 AND i.id_workflow = ${WO_STATUS_IN_TRANSIT}))
             AND i.id_dealer_provider = ?
             AND dp.id_dealer IN (${sqlMarks(dealerIds)})`,
    params,
  }
}

/**
 * Service Reminders: los dealers de las filas de rol del usuario (como legacy, que no mira los dealers del pedido:
 * `public/php/api/modulos/workorders/index.php:72-99`), solo si el usuario recibe ese aviso
 * (`usuarios.receive_notif_reminder_service_created`, que en legacy decide el navegador), con la lista de recordatorios de
 * la relación vigente de cada dealer con la empresa (`DealerRelService::getCompanyAdditionalInfo`).
 */
export function woReminderSourcesQuery(viewer: WoViewer): SqlPart {
  return {
    sql: `SELECT dr.id AS id_dealer_rel, dr.id_dealer_customer AS id_dealer, dra.json_service_notification AS reminders,
                 GET_DEALER_NAME_BY_PROVIDER(dr.id_dealer_provider, dr.id_dealer_customer) AS dealer_name
            FROM DEALER_REL dr
            LEFT JOIN DEALER_REL_ADDITIONAL dra ON dra.ID = dr.id
           WHERE dr.id_dealer_provider = ?
             AND dr.estado = 1
             AND dr.fecha_end IS NULL
             AND dr.id_dealer_customer IN (
                   SELECT rr.id_dealer_asigned
                     FROM USUARIO_ROL_REL rr
                     INNER JOIN ROL r ON r.id_rol = rr.id_rol
                     INNER JOIN usuarios u ON u.id_usuario = rr.id_usuario
                    WHERE rr.id_usuario = ? AND r.estado = 1 AND rr.id_dealer_asigned > 0
                      AND u.receive_notif_reminder_service_created = 1)
           ORDER BY dr.id_dealer_customer, dr.fecha_ini, dr.id`,
    params: [viewer.idCompany, viewer.idUsuario],
  }
}

/**
 * El nombre de cada recordatorio: «dealer - departamento - servicio», del servicio configurado. PAREJA: la subconsulta
 * `json_list_notif_services` de `DealerRelDao::load` (`public/php/dao/DealerRelDao.php:70-83`) y
 * `DealerRelServiceHelper::getServiceNameById` (`public/php/services/DealerRelServiceHelper.php:30-37`); legacy no usa el
 * `name` guardado en el JSON. Acá, además, el servicio tiene que ser de la empresa de la sesión.
 */
export function woReminderNamesQuery(idCompany: number, serviceIds: readonly number[]): SqlPart {
  if (serviceIds.length === 0) throw new Error('At least one service id is required')
  return {
    sql: `SELECT _is.id AS id, CONCAT(GET_DEALER_NAME_BY_PROVIDER(d.id_dealer_provider, d.id_dealer), ' - ', d.nombre, ' - ', _is.nombre) AS name
            FROM INVOICE_SERVICE _is
            INNER JOIN DEPARTMENT d ON d.id = _is.id_department
           WHERE _is.id IN (${sqlMarks(serviceIds)})
             AND _is.id_dealer_provider = ?`,
    params: [...serviceIds, idCompany],
  }
}

/**
 * Cuántas WO de hoy tienen ese servicio en ese dealer. PAREJA: `countWoCreated`
 * (`public/php/api/modulos/workorders/index.php:208-219`), que trae hasta 100 WO enteras para contarlas: acá un `COUNT`
 * (§7.6). Mismo FROM corto de la lista y el alcance por usuario de `InvoiceService::load` (L-046). El día va semiabierto
 * (D-F) y «hoy» por parámetro (D-E).
 */
export function woReminderCountQuery(viewer: WoViewer, idDealer: number, idService: number, today: string): SqlPart {
  const scope = woUserScopePart(viewer)
  return {
    sql: `SELECT COUNT(*) AS n ${WORK_ORDERS_COUNT_FROM}
           WHERE EXISTS (SELECT isr.id FROM INVOICE_SERVICE_REL isr WHERE isr.id_service_invoice = ? AND isr.id_invoice = i.id)
             AND i.fecha_alta >= ? AND i.fecha_alta < DATE_ADD(?, INTERVAL 1 DAY)
             AND i.estado = 1
             AND i.id_dealer_provider = ?
             AND dpto.id_dealer = ? ${scope?.sql ?? ''}`,
    params: [idService, today, today, viewer.idCompany, idDealer, ...(scope?.params ?? [])],
  }
}

/** ¿Algún servicio de esos dealers tiene repetición? PAREJA: `InvoiceServiceDao::hasRepetitionInterval` (`public/php/dao/services/InvoiceServiceDao.php:197-211`). */
export function woRepetitionsExistQuery(idCompany: number, dealerIds: readonly number[]): SqlPart {
  if (dealerIds.length === 0) throw new Error('At least one dealer id is required')
  return {
    sql: `SELECT EXISTS (SELECT 1 FROM INVOICE_SERVICE s
                          INNER JOIN DEPARTMENT d ON d.id = s.id_department
                         WHERE d.id_dealer IN (${sqlMarks(dealerIds)}) AND s.repetition_interval > 0
                           AND s.id_dealer_provider = ? AND d.id_dealer_provider = ?) AS tiene`,
    params: [...dealerIds, idCompany, idCompany],
  }
}

/**
 * Repeticiones («Recurrent Service reminder», L-123, M-135). PAREJA: `InvoiceHelper::fetch` + `InvoiceService::load` con
 * `hasAlarmRepetition` (`public/php/api/modulos/invoice/InvoiceHelper.php:109-126`, `public/php/dao/InvoiceDao.php:162-180`),
 * copiada: WO activas con un servicio con intervalo N, creadas hace entre N y N+6 días, cuyo auto no tiene ninguna WO
 * activa de la empresa con un servicio «de corte»; orden por fecha de alta y número descendentes, hasta 100. Diferencia
 * (D-E): legacy usa `CURRENT_DATE` de la base; acá «hoy» llega como parámetro.
 */
export function woRepetitionsQuery(viewer: WoViewer, dealerIds: readonly number[], today: string): SqlPart {
  if (dealerIds.length === 0) throw new Error('At least one dealer id is required')
  const scope = woUserScopePart(viewer)
  return {
    sql: `SELECT i.id AS id, i.full_nro AS full_nro, i.fecha_alta AS fecha_alta, c.vin AS vin, c.year AS car_year, c.color AS car_color,
                 make.nombre AS make_name, model.nombre AS model_name, GET_SERVICES_NAMES_BY_WO(i.id) AS invoice_services_names
            ${WORK_ORDERS_FROM}
           WHERE i.id IN (
                   SELECT i2.id FROM INVOICE i2
                   INNER JOIN INVOICE_SERVICE_REL isr ON isr.id_invoice = i2.id
                   INNER JOIN INVOICE_SERVICE lis ON lis.id = isr.id_service_invoice
                   INNER JOIN DEPARTMENT d ON d.id = i2.id_department
                   WHERE lis.repetition_interval > 0
                     AND DATEDIFF(?, DATE(i2.fecha_alta)) BETWEEN lis.repetition_interval AND lis.repetition_interval + 6
                     AND i2.id_dealer_provider = ? AND d.id_dealer IN (${sqlMarks(dealerIds)}) AND i2.estado = 1
                     AND NOT EXISTS (
                           SELECT li.id FROM INVOICE li
                           INNER JOIN INVOICE_SERVICE_REL lisr ON lisr.id_invoice = li.id
                           INNER JOIN INVOICE_SERVICE_BREAK_INTERVAL isbi ON isbi.id_inv_service_break = lisr.id_service_invoice
                           WHERE li.id_car = i2.id_car AND li.id_dealer_provider = i2.id_dealer_provider AND li.estado = 1))
             AND i.estado = 1
             AND i.id_dealer_provider = ?
             AND dpto.id_dealer IN (${sqlMarks(dealerIds)}) ${scope?.sql ?? ''}
           ORDER BY i.fecha_alta DESC, i.wo_nro DESC, i.id DESC
           LIMIT ?`,
    params: [today, viewer.idCompany, ...dealerIds, viewer.idCompany, ...dealerIds, ...(scope?.params ?? []), WO_READ_LIMIT],
  }
}
