import type { LucideIcon } from 'lucide-react'
import {
  LayoutDashboard,
  AlertCircle,
  Gauge,
  Blocks,
  FileBarChart,
  Target,
  Landmark,
  Wallet,
  ReceiptText,
  Shield,
  Layers,
  Receipt,
  List,
  PieChart,
  Repeat,
  Settings,
  CalendarCheck,
  CarFront,
  Hourglass,
  Banknote,
  FilePlus2,
  ClipboardList,
} from 'lucide-react'
import type { MessageKey } from '@/lib/i18n/messages'
import {
  canAccessBillingInvoices,
  canAccessBusinessKpis,
  canAccessMonthlyClosing,
  canAccessOpenInvoices,
  canAccessReconciliations,
  canAccessWoToBeBilled,
  canAccessWorkOrders,
  canAccessIncomeByDealer,
  canAccessPayrollDashboard,
  canAccessProductionVsGoal,
  canAccessWindowTintClosing,
} from '@/lib/auth/payroll-access'
import { canAccessDailyPunch, canAccessSystemConfig } from '@/lib/auth/ttk-permissions'
import { canManageRoleTemplates, canViewRoles } from '@/lib/auth/roles-permissions'
import { canAccessExpenses } from '@/lib/auth/expenses-permissions'
import type { SrsMeUser } from '@/lib/auth/types'

export interface NavItemDef {
  nameKey: MessageKey
  href: string
  icon: LucideIcon
  children?: NavItemDef[]
}

export interface NavItem extends NavItemDef {
  name: string
  children?: NavItem[]
}

export const ALL_NAVIGATION: NavItemDef[] = [
  { nameKey: 'nav.dashboard', href: '/', icon: LayoutDashboard },
  { nameKey: 'nav.punchReport', href: '/issues', icon: AlertCircle },
  {
    nameKey: 'nav.reports',
    href: '/reports/business-kpis',
    icon: FileBarChart,
    children: [
      { nameKey: 'nav.businessKpis', href: '/reports/business-kpis', icon: Gauge },
      { nameKey: 'nav.productionVsGoal', href: '/reports/production-vs-goal', icon: Target },
      { nameKey: 'nav.incomeByDealer', href: '/reports/income-by-dealer', icon: Landmark },
      { nameKey: 'nav.monthlyClosing', href: '/reports/monthly-closing', icon: CalendarCheck },
      { nameKey: 'nav.windowTintClosing', href: '/reports/window-tint-closing', icon: CarFront },
      { nameKey: 'nav.openInvoices', href: '/reports/open-invoices', icon: Hourglass },
    ],
  },
  // Work Orders (plans/plan-wo-v0-e1-lista): la lista. La maqueta quedó fuera del menú (solo en desarrollo, por su
  // dirección: `DEV_ONLY_HREFS`). Duplicated y By Vendors se suman acá cuando existan (etapas 4 y 6).
  { nameKey: 'nav.workOrders', href: '/work-orders', icon: ClipboardList },
  {
    nameKey: 'nav.billing',
    href: '/billing/invoices',
    icon: Wallet,
    children: [
      { nameKey: 'nav.invoices', href: '/billing/invoices', icon: ReceiptText },
      { nameKey: 'nav.woToBeBilled', href: '/billing/wo-to-be-billed', icon: FilePlus2 },
      { nameKey: 'nav.reconciliations', href: '/billing/reconciliations', icon: Banknote },
    ],
  },
  {
    nameKey: 'nav.expenses',
    href: '/expenses',
    icon: Receipt,
    children: [
      { nameKey: 'nav.expensesList', href: '/expenses', icon: List },
      { nameKey: 'nav.expensesAnalytics', href: '/expenses/analytics', icon: PieChart },
      { nameKey: 'nav.expensesRecurring', href: '/expenses/recurring', icon: Repeat },
      { nameKey: 'nav.expensesSettings', href: '/expenses/settings', icon: Settings },
    ],
  },
  {
    nameKey: 'nav.rolesAdmin',
    href: '/roles',
    icon: Shield,
    children: [
      { nameKey: 'nav.rolesList', href: '/roles', icon: Shield },
      { nameKey: 'nav.roleTemplates', href: '/roles/templates', icon: Layers },
    ],
  },
  { nameKey: 'nav.components', href: '/components', icon: Blocks },
]

export const PROD_NAV_HREFS = ['/', '/issues'] as const

/** Externals (isCompanyTypeCompany): Punch Report only — no Dashboard home. */
export const PROD_NAV_HREFS_EXTERNAL = ['/issues'] as const

/*
 * Reports: one permission per report (migration 033, tema 10 of plans/plan-reunion-juan-18-11); Admin General/Company
 * always pass the permission. Monthly Closing, Window Tint Closing and Open Invoices also need their own check of the
 * company, admins included.
 */

/** Business KPIs: «Report Pro > Business KPIs» (148). */
export const PROD_KPI_HREFS = ['/reports/business-kpis'] as const

/** Production vs Goal: «Report Pro > Production vs Goal by Dealer» (149). */
export const PROD_GOAL_HREFS = ['/reports/production-vs-goal'] as const

/** Income by Dealer: «Report Pro > Income by Dealer» (150). */
export const INCOME_BY_DEALER_HREFS = ['/reports/income-by-dealer'] as const

/** Monthly Closing: «Report Pro > Monthly Closing» (151) + the company's check. */
export const MONTHLY_CLOSING_NAV_HREFS = ['/reports/monthly-closing'] as const

/** Window Tint Closing: «Report Pro > Window Tint Closing» (152) + the company's check. */
export const TINT_CLOSING_NAV_HREFS = ['/reports/window-tint-closing'] as const

/**
 * Open Invoices and its snapshots (`/reports/open-invoices/snapshots/[id]`, by prefix): «Report Pro > Open Invoices»
 * (153) + the company's check.
 */
export const PROD_OPEN_INVOICES_HREFS = ['/reports/open-invoices'] as const

/** Billing routes gated by ROL_ACCION Invoices module access (15) or system admin. */
export const BILLING_NAV_HREFS = ['/billing/invoices'] as const

/** WO to be Billed: internos con 15 y 16, o admin (`canAccessWoToBeBilled`, plans/plan-wo-to-be-billed-v0). */
export const WO_TO_BE_BILLED_NAV_HREFS = ['/billing/wo-to-be-billed'] as const

/** Reconciliations: internos con 15, o admin (`canAccessReconciliations`, plans/plan-reconciliations-v0 T8). */
export const RECONCILIATIONS_NAV_HREFS = ['/billing/reconciliations'] as const

/** Work Orders: solo el Admin General, con «Work Orders > Module Access» (`canAccessWorkOrders`, plans/plan-wo-v0-e1-lista). */
export const WORK_ORDERS_NAV_HREFS = ['/work-orders'] as const

/** Roles Admin — gated by ROL_ACCION 42 (list/view). Includes the Role Templates sub-route. */
export const ROLES_NAV_HREFS = ['/roles', '/roles/templates'] as const

/** Role Templates — 144, Admin Company, or Admin General (`canManageRoleTemplates`). */
const ROLE_TEMPLATES_NAV_HREFS = ['/roles/templates'] as const

/** System settings — gated by ROL_ACCION 141 or system admin (`canAccessSystemConfig`). */
export const SETTINGS_NAV_HREFS = ['/settings'] as const

/**
 * Expenses — gated by the company's «Expenses» check, then ROL_ACCION 111 or system admin
 * (`canAccessExpenses`). The sub-routes (`/expenses/new`, `/expenses/[id]/edit`,
 * `/expenses/recurring/[id]`) open by prefix.
 */
export const EXPENSES_NAV_HREFS = [
  '/expenses',
  '/expenses/analytics',
  '/expenses/recurring',
  '/expenses/settings',
] as const

/**
 * Pantallas que existen solo para dev: en producción no están en ningún módulo y quedan negadas, como lo no
 * clasificado (plans/plan-buenas-practicas-v0, 4.6). Están acá para que `navigation.test.ts` pueda exigir que toda
 * pantalla de `app/(dashboard)` esté clasificada.
 */
export const DEV_ONLY_HREFS = [
  '/components',
  '/components/work-orders-mock',
  '/components/work-orders-mock/duplicated',
  '/components/work-orders-mock/vendors',
  '/reports/payroll-report',
] as const

export function isDevEnvironment() {
  return process.env.NODE_ENV === 'development'
}

function matchesHrefs(pathname: string, hrefs: readonly string[]) {
  return hrefs.some((href) => pathname === href || pathname.startsWith(`${href}/`))
}

/** Company module checks (legacy dealer_edit > Modules & function access), from `/me`. */
export interface CompanyModules {
  companyHasExpenses: boolean
  companyHasMonthlyClosing: boolean
  companyHasTintClosing: boolean
  companyHasOpenInvoices: boolean
}

/** The company checks of the logged user. The menu and the screen guard use this one. */
export function companyModulesOf(user: SrsMeUser | null | undefined): CompanyModules {
  return {
    companyHasExpenses: Boolean(user?.hasExpenses),
    companyHasMonthlyClosing: Boolean(user?.hasMonthlyClosing),
    companyHasTintClosing: Boolean(user?.hasTintClosing),
    companyHasOpenInvoices: Boolean(user?.hasOpenInvoices),
  }
}

/**
 * Routes of a module the company doesn't have. Applies in dev too: the dev bypass is for permissions
 * only, the company checks always count.
 */
export function isCompanyModuleBlockedPath(pathname: string, modules: CompanyModules) {
  if (!modules.companyHasExpenses && matchesHrefs(pathname, EXPENSES_NAV_HREFS)) return true
  if (!modules.companyHasMonthlyClosing && matchesHrefs(pathname, MONTHLY_CLOSING_NAV_HREFS)) return true
  if (!modules.companyHasTintClosing && matchesHrefs(pathname, TINT_CLOSING_NAV_HREFS)) return true
  if (!modules.companyHasOpenInvoices && matchesHrefs(pathname, PROD_OPEN_INVOICES_HREFS)) return true
  return false
}

export function isProdAllowedPath(
  pathname: string,
  canAccessProdKpis = false,
  canAccessBillingInvoices = false,
  isCompanyTypeCompany = false,
  canViewRoles = false,
  canManageRoleTemplates = false,
  canAccessSystemConfig = false,
  canAccessProductionGoal = false,
  canAccessExpenses = false,
  canAccessMonthlyClosing = false,
  canAccessWindowTintClosing = false,
  canAccessOpenInvoices = false,
  canAccessIncomeByDealer = false,
  canAccessWoToBeBilled = false,
  canAccessReconciliations = false,
  canAccessWorkOrders = false,
) {
  if (pathname === '/') return !isCompanyTypeCompany
  if (pathname === '/issues') return true
  const matches = (hrefs: readonly string[]) => matchesHrefs(pathname, hrefs)
  if (canAccessExpenses && matches(EXPENSES_NAV_HREFS)) return true
  if (canAccessProdKpis && matches(PROD_KPI_HREFS)) return true
  if (canAccessProductionGoal && matches(PROD_GOAL_HREFS)) return true
  if (canAccessIncomeByDealer && matches(INCOME_BY_DEALER_HREFS)) return true
  if (canAccessMonthlyClosing && matches(MONTHLY_CLOSING_NAV_HREFS)) return true
  if (canAccessWindowTintClosing && matches(TINT_CLOSING_NAV_HREFS)) return true
  if (canAccessOpenInvoices && matches(PROD_OPEN_INVOICES_HREFS)) return true
  if (canAccessBillingInvoices && matches(BILLING_NAV_HREFS)) return true
  if (canAccessWoToBeBilled && matches(WO_TO_BE_BILLED_NAV_HREFS)) return true
  if (canAccessReconciliations && matches(RECONCILIATIONS_NAV_HREFS)) return true
  if (canAccessWorkOrders && matches(WORK_ORDERS_NAV_HREFS)) return true
  if (canManageRoleTemplates && matches(ROLE_TEMPLATES_NAV_HREFS)) return true
  if (canAccessSystemConfig && matches(SETTINGS_NAV_HREFS)) return true
  if (canViewRoles && (pathname === '/roles' || pathname.startsWith('/roles/'))) {
    // Templates requires 144 — do not open via 42 alone.
    if (pathname === '/roles/templates' || pathname.startsWith('/roles/templates/')) {
      return false
    }
    return true
  }
  return false
}

function localizeNavItem(item: NavItemDef, t: (key: MessageKey) => string): NavItem {
  return {
    ...item,
    name: t(item.nameKey),
    children: item.children?.map((child) => localizeNavItem(child, t)),
  }
}

export function getVisibleNavigation(options: {
  isDev: boolean
  canAccessTtk: boolean
  canAccessProdKpis?: boolean
  /** Production vs Goal (149 or admin). */
  canAccessProductionGoal?: boolean
  /** Income by Dealer (150 or admin). */
  canAccessIncomeByDealer?: boolean
  canAccessBillingInvoices?: boolean
  canViewRoles?: boolean
  /** Shows the Role Templates child item, independent of `canViewRoles`. */
  canManageRoleTemplates?: boolean
  /** External dealer company (type === 1): hide Dashboard nav item. */
  isCompanyTypeCompany?: boolean
  /** Expenses group (company check, then 111 or admin). */
  canAccessExpenses?: boolean
  /** Monthly Closing (151 or admin, + the company's check). */
  canAccessMonthlyClosing?: boolean
  /** Window Tint Closing (152 or admin, + the company's check). */
  canAccessWindowTintClosing?: boolean
  /** Open Invoices (153 or admin, + the company's check): a role with only this permission sees the menu too. */
  canAccessOpenInvoices?: boolean
  /** WO to be Billed (internal, 15 and 16 or admin). */
  canAccessWoToBeBilled?: boolean
  /** Reconciliations (internal, 15 or admin). */
  canAccessReconciliations?: boolean
  /** Work Orders (solo el Admin General, con 4, sesión interna y lado proveedor). */
  canAccessWorkOrders?: boolean
  /** Company checks: in dev the menu shows everything except the modules the company doesn't have. */
  companyModules: CompanyModules
  t: (key: MessageKey) => string
}): NavItem[] {
  const {
    isDev,
    canAccessTtk,
    canAccessProdKpis = false,
    canAccessProductionGoal = false,
    canAccessIncomeByDealer = false,
    canAccessBillingInvoices = false,
    canViewRoles = false,
    canManageRoleTemplates = false,
    isCompanyTypeCompany = false,
    canAccessExpenses = false,
    canAccessMonthlyClosing = false,
    canAccessWindowTintClosing = false,
    canAccessOpenInvoices = false,
    canAccessWoToBeBilled = false,
    canAccessReconciliations = false,
    canAccessWorkOrders = false,
    companyModules,
    t,
  } = options

  const withoutDashboard = (items: NavItem[]): NavItem[] =>
    isCompanyTypeCompany ? items.filter((item) => item.href !== '/') : items

  if (isDev) {
    const visible = (href: string) => !isCompanyModuleBlockedPath(href, companyModules)
    return withoutDashboard(
      ALL_NAVIGATION.filter((item) => visible(item.href))
        .map((item) =>
          item.children
            ? { ...item, children: item.children.filter((child) => visible(child.href)) }
            : item,
        )
        .map((item) => localizeNavItem(item, t)),
    )
  }

  if (
    !canAccessTtk &&
    !canAccessProdKpis &&
    !canAccessProductionGoal &&
    !canAccessIncomeByDealer &&
    !canAccessBillingInvoices &&
    !canViewRoles &&
    !canManageRoleTemplates &&
    !canAccessExpenses &&
    !canAccessMonthlyClosing &&
    !canAccessWindowTintClosing &&
    !canAccessOpenInvoices &&
    !canAccessWoToBeBilled &&
    !canAccessReconciliations &&
    !canAccessWorkOrders
  ) {
    return []
  }

  const ttkHrefs = isCompanyTypeCompany ? PROD_NAV_HREFS_EXTERNAL : PROD_NAV_HREFS
  const allowedHrefs: readonly string[] = [
    ...(canAccessTtk ? ttkHrefs : []),
    ...(canAccessProdKpis ? PROD_KPI_HREFS : []),
    ...(canAccessProductionGoal ? PROD_GOAL_HREFS : []),
    ...(canAccessIncomeByDealer ? INCOME_BY_DEALER_HREFS : []),
    ...(canAccessMonthlyClosing ? MONTHLY_CLOSING_NAV_HREFS : []),
    ...(canAccessWindowTintClosing ? TINT_CLOSING_NAV_HREFS : []),
    ...(canAccessOpenInvoices ? PROD_OPEN_INVOICES_HREFS : []),
    ...(canAccessBillingInvoices ? BILLING_NAV_HREFS : []),
    ...(canAccessWoToBeBilled ? WO_TO_BE_BILLED_NAV_HREFS : []),
    ...(canAccessReconciliations ? RECONCILIATIONS_NAV_HREFS : []),
    ...(canAccessWorkOrders ? WORK_ORDERS_NAV_HREFS : []),
    ...(canViewRoles ? ['/roles'] : []),
    ...(canManageRoleTemplates ? ROLE_TEMPLATES_NAV_HREFS : []),
    ...(canAccessExpenses ? EXPENSES_NAV_HREFS : []),
  ]

  return withoutDashboard(
    ALL_NAVIGATION.filter(
      (item) =>
        allowedHrefs.includes(item.href) ||
        (item.children?.some((child) => allowedHrefs.includes(child.href)) ?? false),
    )
      .map((item) =>
        item.children
          ? {
              ...item,
              children: item.children.filter((child) => allowedHrefs.includes(child.href)),
            }
          : item,
      )
      .map((item) => localizeNavItem(item, t)),
  )
}

/**
 * Qué ve un usuario en una pantalla del panel (plans/plan-buenas-practicas-v0, 4.6). Una sola función: la usa el guard
 * del marco en cada cambio de dirección. Sin redirecciones: lo que no se permite se ve como «Access denied» dentro del
 * marco y la dirección queda (D11). Al externo en `/` lo manda a Punch Report el `proxy.ts`, antes de dibujar.
 * - `no-dashboard`: el rol no entra al panel (`access.noDashboardAccess`);
 * - `no-modules`: en producción, ningún módulo habilitado (`access.needTtk`);
 * - `no-module`: un módulo que la empresa no tiene, también en dev (el bypass de dev es solo para permisos);
 * - `denied`: la pantalla no está permitida para el rol, o no está clasificada.
 */
export type ScreenAccess = 'allowed' | 'no-dashboard' | 'no-modules' | 'no-module' | 'denied'

export function getScreenAccess(
  pathname: string,
  me: { user: SrsMeUser | null; permissionIds: readonly number[] },
  options: { isDev: boolean },
): ScreenAccess {
  const { user } = me
  const hasPermission = (id: number) => me.permissionIds.includes(id)
  if (!canAccessPayrollDashboard(user)) return 'no-dashboard'

  const access = {
    ttk: canAccessDailyPunch(hasPermission, user?.isSystemAdmin),
    prodKpis: canAccessBusinessKpis(user, hasPermission),
    productionGoal: canAccessProductionVsGoal(user, hasPermission),
    incomeByDealer: canAccessIncomeByDealer(user, hasPermission),
    billing: canAccessBillingInvoices(user, hasPermission),
    roles: canViewRoles(hasPermission, user?.isSystemAdmin),
    roleTemplates: canManageRoleTemplates(hasPermission, user?.isSystemAdmin),
    settings: canAccessSystemConfig(hasPermission, user?.isSystemAdmin),
    expenses: canAccessExpenses(hasPermission, user?.isSystemAdmin, user?.hasExpenses),
    closing: canAccessMonthlyClosing(user, hasPermission),
    tintClosing: canAccessWindowTintClosing(user, hasPermission),
    // Entra en hasAnyModule: un rol con solo Open Invoices no ve «sin módulos» (review 1 de plans/plan-reporte-javier).
    openInvoices: canAccessOpenInvoices(user, hasPermission),
    woToBeBilled: canAccessWoToBeBilled(user, hasPermission),
    reconciliations: canAccessReconciliations(user, hasPermission),
    workOrders: canAccessWorkOrders(user, hasPermission),
  }
  const hasAnyModule = Object.values(access).some(Boolean)
  if (!hasAnyModule) return options.isDev ? 'allowed' : 'no-modules'

  const isExternal = Boolean(user?.isCompanyTypeCompany)
  if (isExternal && pathname === '/') return 'denied'

  if (isCompanyModuleBlockedPath(pathname, companyModulesOf(user))) return 'no-module'
  if (options.isDev) return 'allowed'

  return isProdAllowedPath(
    pathname,
    access.prodKpis,
    access.billing,
    isExternal,
    access.roles,
    access.roleTemplates,
    access.settings,
    access.productionGoal,
    access.expenses,
    access.closing,
    access.tintClosing,
    access.openInvoices,
    access.incomeByDealer,
    access.woToBeBilled,
    access.reconciliations,
    access.workOrders,
  )
    ? 'allowed'
    : 'denied'
}
