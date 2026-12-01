'use client'

import { useEffect, useRef, useState } from 'react'
import { AppLink } from '@/components/shared/app-link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { useSidebar } from '@/lib/sidebar-context'
import { m, AnimatePresence } from 'framer-motion'
import {
  ChevronLeft,
  ChevronRight,
  User,
  LogOut,
  ChevronDown,
  ArrowLeft,
  Settings2,
} from 'lucide-react'
import { Logo } from '@/components/brand/logo'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { providerLogoUrl, userAvatarUrl } from '@/lib/face/face-proxy-url'
import { useProviderBranding } from '@/hooks/use-provider-branding'
import { brandingLogoUrl } from '@/lib/srs-provider-branding-api'
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Sheet,
  SheetContent,
  SheetTitle,
} from '@/components/ui/sheet'
import { useSrsMe } from '@/lib/auth/use-srs-me'
import { canAccessDailyPunch } from '@/lib/auth/ttk-permissions'
import {
  canAccessBusinessKpis,
  canAccessBillingInvoices,
  canAccessIncomeByDealer,
  canAccessMonthlyClosing,
  canAccessOpenInvoices,
  canAccessReconciliations,
  canAccessWoToBeBilled,
  canAccessProductionVsGoal,
  canAccessWindowTintClosing,
  companyHasClosingReports,
} from '@/lib/auth/payroll-access'
import { canManageRoleTemplates, canViewRoles } from '@/lib/auth/roles-permissions'
import { canAccessExpenses } from '@/lib/auth/expenses-permissions'
import { getVisibleNavigation, isDevEnvironment } from '@/lib/navigation'
import { getAppTitle } from '@/lib/branding'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { SrsMeUser } from '@/lib/auth/types'

function userInitials(nombre: string) {
  const parts = nombre.trim().split(/\s+/).filter(Boolean)
  if (parts.length === 0) return '?'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase()
}

function profileRoleLabel(
  user: SrsMeUser | null,
  systemAdminLabel: string,
) {
  if (!user) return '—'
  if (user.isSystemAdmin) {
    return user.rolSystemV2Name ?? systemAdminLabel
  }
  return user.rolSystemV2Name ?? user.dealerName ?? '—'
}

function ProfileField({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null
  return (
    <div className="flex flex-col gap-0.5">
      <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {label}
      </span>
      <span className="text-sm text-foreground">{value}</span>
    </div>
  )
}

// Shared nav content used by both desktop aside and mobile sheet
function SidebarInner({
  isMobileSheet = false,
  onNavigate,
}: {
  isMobileSheet?: boolean
  onNavigate?: () => void
}) {
  const pathname = usePathname()
  const { collapsed, setCollapsed } = useSidebar()
  const { user, hasPermission } = useSrsMe()
  const { t } = useTranslation()
  const [profileOpen, setProfileOpen] = useState(false)
  const logoutForm = useRef<HTMLFormElement>(null)
  const toPhpForm = useRef<HTMLFormElement>(null)
  /** Accordion: at most one parent group expanded (by href). */
  const [expandedGroupHref, setExpandedGroupHref] = useState<string | null>(null)

  // On mobile sheet, always treat as expanded
  const effectiveCollapsed = isMobileSheet ? false : collapsed

  const canAccessTtk = canAccessDailyPunch(hasPermission, user?.isSystemAdmin)
  const navigation = getVisibleNavigation({
    isDev: isDevEnvironment(),
    canAccessTtk,
    canAccessProdKpis: canAccessBusinessKpis(user, hasPermission),
    canAccessProductionGoal: canAccessProductionVsGoal(user, hasPermission),
    canAccessIncomeByDealer: canAccessIncomeByDealer(user, hasPermission),
    canAccessBillingInvoices: canAccessBillingInvoices(user, hasPermission),
    canViewRoles: canViewRoles(hasPermission, user?.isSystemAdmin),
    canManageRoleTemplates: canManageRoleTemplates(hasPermission, user?.isSystemAdmin),
    isCompanyTypeCompany: Boolean(user?.isCompanyTypeCompany),
    canAccessExpenses: canAccessExpenses(hasPermission, user?.isSystemAdmin, user?.hasExpenses),
    canAccessMonthlyClosing: canAccessMonthlyClosing(user, hasPermission),
    canAccessWindowTintClosing: canAccessWindowTintClosing(user, hasPermission),
    canAccessOpenInvoices: canAccessOpenInvoices(user, hasPermission),
    canAccessWoToBeBilled: canAccessWoToBeBilled(user, hasPermission),
    canAccessReconciliations: canAccessReconciliations(user, hasPermission),
    companyModules: {
      companyHasExpenses: Boolean(user?.hasExpenses),
      companyHasClosingReports: companyHasClosingReports(user),
    },
    t,
  })

  useEffect(() => {
    const activeGroup = navigation.find((item) => {
      const kids = item.children ?? []
      if (kids.length === 0) return false
      return kids.some(
        (child) => pathname === child.href || pathname.startsWith(`${child.href}/`),
      )
    })
    setExpandedGroupHref(activeGroup?.href ?? null)
    // Only re-sync when the route changes; navigation identity changes often.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- intentional: pathname drives accordion
  }, [pathname])

  const displayName = user?.nombre ?? t('sidebar.user')
  const displayRole =
    user?.rolSystemV2Name ?? user?.dealerName ?? user?.email ?? 'SRS'
  const appTitle = getAppTitle(user)
  const initials = userInitials(displayName)
  const photoSrc = userAvatarUrl(user)

  // Tenant identity sits above the SRS wordmark: the contratista logo when it
  // has one loaded, its razón social otherwise. Neither exists for a system
  // admin, and then the rail just shows the wordmark.
  // The `me` logo paints on first render; the branding one takes over once loaded
  // and wins, since it is the logo configured for v0.
  const { data: branding } = useProviderBranding()
  const tenantLogoSrc = brandingLogoUrl(branding) ?? providerLogoUrl(user)
  const tenantName = user?.providerName?.trim() || null
  const showTenantSlot = Boolean(tenantLogoSrc) || Boolean(tenantName && !effectiveCollapsed)

  return (
    <div className="flex h-full flex-col">
      {/* Tenant identity */}
      {showTenantSlot && (
        <>
          <div
            className={cn(
              'flex justify-center',
              effectiveCollapsed ? 'px-3 pt-3' : 'px-4 pt-4',
            )}
          >
            {tenantLogoSrc ? (
              <img
                src={tenantLogoSrc}
                alt={appTitle}
                className={cn(
                  'block rounded bg-white object-contain',
                  effectiveCollapsed ? 'w-12' : 'w-full max-w-[200px]',
                )}
              />
            ) : (
              <span className="truncate text-xs font-medium uppercase tracking-wide text-sidebar-muted-foreground">
                {tenantName}
              </span>
            )}
          </div>
          <div className="mx-4 mt-4 h-px bg-white/15" />
        </>
      )}

      {/* Header with wordmark and Collapse Button */}
      <div className="flex h-16 items-center justify-between border-b border-sidebar-border px-3">
        <AnimatePresence mode="wait">
          {!effectiveCollapsed ? (
            <m.div
              key="expanded"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="flex items-center pl-1"
            >
              <Logo size="sidebar" />
            </m.div>
          ) : (
            <m.div
              key="collapsed"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
              className="mx-auto flex items-center justify-center"
            >
              <Logo size="compact" descriptor={false} />
            </m.div>
          )}
        </AnimatePresence>

        {/* Collapse Button — desktop only */}
        {!isMobileSheet && !effectiveCollapsed && (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={() => setCollapsed(true)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-sidebar-muted-foreground transition-all duration-200 hover:bg-white/8 hover:text-white"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{t('sidebar.collapseMenu')}</TooltipContent>
          </Tooltip>
        )}
      </div>

      {/* Expand Button when collapsed — desktop only */}
      {!isMobileSheet && effectiveCollapsed && (
        <div className="flex justify-center py-3 border-b border-sidebar-border">
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                onClick={() => setCollapsed(false)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-sidebar-muted-foreground transition-all duration-200 hover:bg-white/8 hover:text-white"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </TooltipTrigger>
            <TooltipContent side="right">{t('sidebar.expandMenu')}</TooltipContent>
          </Tooltip>
        </div>
      )}

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto py-4 px-3">
        <div className="space-y-1">
          {navigation.map((item) => {
            const childItems = item.children ?? []
            const hasChildren = childItems.length > 0
            const childActive = childItems.some(
              (child) => pathname === child.href || pathname.startsWith(`${child.href}/`),
            )
            const isActive = hasChildren ? childActive : pathname === item.href
            const isGroupOpen = expandedGroupHref === item.href
            const Icon = item.icon

            const itemClassName = cn(
              'group relative flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-all duration-200',
              isActive
                ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground shadow-sm ring-1 ring-white/25'
                : 'text-sidebar-muted-foreground hover:bg-white/8 hover:text-white',
              effectiveCollapsed && 'justify-center px-0',
            )

            const activeBar = isActive ? (
              <m.div
                layoutId="activeIndicator"
                className="absolute left-0 top-1/2 -translate-y-1/2 w-1 h-6 bg-white rounded-r-full shadow-sm shadow-white/40"
                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
              />
            ) : null

            const iconEl = (
              <Icon
                className={cn(
                  'h-5 w-5 shrink-0 transition-all duration-200',
                  isActive
                    ? 'text-white drop-shadow-[0_0_6px_rgba(255,255,255,0.45)]'
                    : 'text-white/70 group-hover:text-white group-hover:drop-shadow-[0_0_4px_rgba(255,255,255,0.35)] group-hover:scale-110',
                )}
              />
            )

            const labelEl = (
              <AnimatePresence>
                {!effectiveCollapsed && (
                  <m.span
                    initial={{ opacity: 0, width: 0 }}
                    animate={{ opacity: 1, width: 'auto' }}
                    exit={{ opacity: 0, width: 0 }}
                    transition={{ duration: 0.15 }}
                    className="min-w-0 flex-1 overflow-hidden whitespace-nowrap text-left"
                  >
                    {item.name}
                  </m.span>
                )}
              </AnimatePresence>
            )

            const toggleGroup = () => {
              setExpandedGroupHref((prev) => (prev === item.href ? null : item.href))
            }

            // Icon rail: parent link + optional child icon links (no accordion labels)
            if (effectiveCollapsed) {
              const linkContent = (
                <AppLink
                  href={item.href}
                  onClick={onNavigate}
                  className={itemClassName}
                >
                  {activeBar}
                  {iconEl}
                </AppLink>
              )

              return (
                <div key={item.href} className="space-y-1">
                  <Tooltip>
                    <TooltipTrigger asChild>{linkContent}</TooltipTrigger>
                    <TooltipContent side="right" className="font-medium">
                      {item.name}
                    </TooltipContent>
                  </Tooltip>
                  {childItems.map((child) => {
                    const thisChildActive = pathname === child.href
                    const ChildIcon = child.icon
                    return (
                      <Tooltip key={child.href}>
                        <TooltipTrigger asChild>
                          <AppLink
                            href={child.href}
                            onClick={onNavigate}
                            className={cn(
                              'group relative flex items-center justify-center rounded-lg px-0 py-2 text-sm font-medium transition-all duration-200',
                              thisChildActive
                                ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground shadow-sm ring-1 ring-white/25'
                                : 'text-sidebar-muted-foreground hover:bg-white/8 hover:text-white',
                            )}
                          >
                            <ChildIcon className="h-4 w-4 shrink-0" />
                          </AppLink>
                        </TooltipTrigger>
                        <TooltipContent side="right" className="font-medium">
                          {child.name}
                        </TooltipContent>
                      </Tooltip>
                    )
                  })}
                </div>
              )
            }

            if (!hasChildren) {
              return (
                <AppLink
                  key={item.href}
                  href={item.href}
                  onClick={onNavigate}
                  className={itemClassName}
                >
                  {activeBar}
                  {iconEl}
                  {labelEl}
                </AppLink>
              )
            }

            return (
              <div key={item.href} className="space-y-1">
                <button
                  type="button"
                  onClick={toggleGroup}
                  aria-expanded={isGroupOpen}
                  className={cn(itemClassName, 'cursor-pointer')}
                >
                  {activeBar}
                  {iconEl}
                  {labelEl}
                  <ChevronDown
                    className={cn(
                      'h-4 w-4 shrink-0 text-white/60 transition-transform duration-200',
                      isGroupOpen && 'rotate-180',
                    )}
                  />
                </button>
                <AnimatePresence initial={false}>
                  {isGroupOpen ? (
                    <m.div
                      key="submenu"
                      initial={{ height: 0, opacity: 0 }}
                      animate={{ height: 'auto', opacity: 1 }}
                      exit={{ height: 0, opacity: 0 }}
                      transition={{ duration: 0.18 }}
                      className="overflow-hidden"
                    >
                      <div className="ml-5 space-y-1 border-l border-[var(--sidebar-subnav-rule)] pl-3">
                        {childItems.map((child) => {
                          const thisChildActive = pathname === child.href
                          const ChildIcon = child.icon
                          return (
                            <AppLink
                              key={child.href}
                              href={child.href}
                              onClick={onNavigate}
                              className={cn(
                                'group flex items-center gap-2.5 rounded-lg px-2.5 py-2 text-[13px] font-medium transition-all duration-200',
                                thisChildActive
                                  ? 'bg-sidebar-accent font-semibold text-sidebar-accent-foreground shadow-sm ring-1 ring-white/25'
                                  : 'text-sidebar-muted-foreground hover:bg-white/8 hover:text-white',
                              )}
                            >
                              <ChildIcon className="h-4 w-4 shrink-0" />
                              <span className="overflow-hidden whitespace-nowrap">{child.name}</span>
                            </AppLink>
                          )
                        })}
                      </div>
                    </m.div>
                  ) : null}
                </AnimatePresence>
              </div>
            )
          })}
        </div>
      </nav>

      {/* User Profile Section */}
      <div className="border-t border-sidebar-border p-3">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              className={cn(
                'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium text-sidebar-muted-foreground hover:bg-white/8 hover:text-white transition-all duration-200',
                effectiveCollapsed && 'justify-center px-0'
              )}
            >
              <Avatar className="h-8 w-8 border-2 border-primary/20 shadow-lg shadow-primary/10">
                <AvatarImage src={photoSrc} alt={displayName} />
                <AvatarFallback className="bg-gradient-to-br from-primary to-accent text-primary-foreground text-xs font-semibold">
                  {initials}
                </AvatarFallback>
              </Avatar>
              {!effectiveCollapsed && (
                <>
                  <div className="flex flex-col items-start flex-1 min-w-0">
                    <span className="text-sidebar-foreground font-medium text-sm truncate w-full">
                      {displayName}
                    </span>
                    <span className="text-sidebar-muted-foreground text-xs truncate w-full">
                      {displayRole}
                    </span>
                  </div>
                  <ChevronDown className="h-4 w-4 text-white/60" />
                </>
              )}
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            side={effectiveCollapsed ? 'right' : 'top'}
            align={effectiveCollapsed ? 'start' : 'center'}
            className="w-56"
          >
            <div className="px-3 py-2">
              <p className="text-sm font-medium">{displayName}</p>
              <p className="text-xs text-muted-foreground">{user?.email || displayRole}</p>
            </div>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2 cursor-pointer"
              onSelect={(e) => {
                e.preventDefault()
                setProfileOpen(true)
              }}
            >
              <User className="h-4 w-4" />
              <span>{t('sidebar.profile')}</span>
            </DropdownMenuItem>
            {user?.isSystemAdmin && (
              <DropdownMenuItem asChild className="gap-2 cursor-pointer">
                <AppLink href="/settings/system" onClick={onNavigate}>
                  <Settings2 className="h-4 w-4" />
                  <span>{t('sidebar.settings')}</span>
                </AppLink>
              </DropdownMenuItem>
            )}
            {/* Volver al legacy y cerrar sesión cambian algo: van por POST (forms ocultos de abajo), nunca por un
                link GET que otro sitio pueda disparar (plans/plan-buenas-practicas-v0, 3.12). Recargan el documento. */}
            <DropdownMenuItem
              className="gap-2 cursor-pointer"
              onSelect={(e) => {
                e.preventDefault()
                toPhpForm.current?.requestSubmit()
              }}
            >
              <ArrowLeft className="h-4 w-4" />
              <span>{t('sidebar.backToLegacy')}</span>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              className="gap-2 cursor-pointer text-destructive focus:text-destructive"
              onSelect={(e) => {
                e.preventDefault()
                logoutForm.current?.requestSubmit()
              }}
            >
              <LogOut className="h-4 w-4" />
              <span>{t('sidebar.logOut')}</span>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <form ref={toPhpForm} method="post" action="/api/sso/to-php" hidden />
        <form ref={logoutForm} method="post" action="/api/auth/logout" hidden />

        <Dialog open={profileOpen} onOpenChange={setProfileOpen}>
          <DialogContent aria-describedby={undefined} className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t('profile.title')}</DialogTitle>
            </DialogHeader>
            <div className="flex items-center gap-4">
              <Avatar className="h-14 w-14 border-2 border-primary/20">
                <AvatarImage src={photoSrc} alt={displayName} />
                <AvatarFallback className="bg-gradient-to-br from-primary to-accent text-primary-foreground font-semibold">
                  {initials}
                </AvatarFallback>
              </Avatar>
              <div className="min-w-0">
                <p className="truncate font-semibold">{displayName}</p>
                <p className="truncate text-sm text-muted-foreground">
                  {profileRoleLabel(user, t('profile.systemAdmin'))}
                </p>
              </div>
            </div>
            <div className="grid gap-4 pt-2">
              <ProfileField label={t('profile.email')} value={user?.email} />
              <ProfileField label={t('profile.employeeId')} value={user?.codigoInterno} />
              <ProfileField label={t('profile.role')} value={profileRoleLabel(user, t('profile.systemAdmin'))} />
              <ProfileField label={t('profile.dealer')} value={user?.dealerName} />
            </div>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  )
}

export function Sidebar() {
  const { mobileOpen, setMobileOpen } = useSidebar()
  const { collapsed } = useSidebar()
  const { t } = useTranslation()

  return (
    <>
      {/* Desktop sidebar — hidden on mobile */}
      <m.aside
        initial={false}
        animate={{ width: collapsed ? 72 : 260 }}
        transition={{ duration: 0.2, ease: 'easeInOut' }}
        className="fixed left-0 top-0 z-(--z-sidebar) h-screen border-r border-sidebar-border bg-sidebar bg-[image:var(--sidebar-gradient)] hidden md:block"
      >
        <SidebarInner />
      </m.aside>

      {/* Mobile sidebar — Sheet overlay, no minimized state */}
      <Sheet open={mobileOpen} onOpenChange={setMobileOpen}>
        <SheetContent aria-describedby={undefined}
          side="left"
          className="p-0 w-[260px] bg-sidebar bg-[image:var(--sidebar-gradient)] border-sidebar-border [&>button]:text-white/60 [&>button]:hover:text-white"
        >
          <SheetTitle className="sr-only">{t('sidebar.navigationMenu')}</SheetTitle>
          <SidebarInner
            isMobileSheet
            onNavigate={() => setMobileOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </>
  )
}
