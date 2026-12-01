'use client'

import { useCallback, useState } from 'react'
import { Plus, Shield } from 'lucide-react'

import { PageHeading } from '@/components/layout/page-heading'
import { FILTER_FIELD_LABEL, FilterPanel, type FilterPanelChip } from '@/components/shared/filter-panel'
import { AccessDenied } from '@/components/layout/access-denied'
import { AccessLevelDialog } from '@/components/roles/access-level-dialog'
import { AssignTemplateDialog } from '@/components/roles/assign-template-dialog'
import { RoleActivityPanel } from '@/components/roles/role-activity-panel'
import { RoleFormDialog } from '@/components/roles/role-form-dialog'
import {
  RoleParentCombobox,
  type RoleParentOption,
} from '@/components/roles/role-parent-combobox'
import { RolePermissionsSheet } from '@/components/roles/role-permissions-sheet'
import { RoleServicesSheet } from '@/components/roles/role-services-sheet'
import {
  RoleTemplateFilterCombobox,
  type RoleTemplateFilterOption,
} from '@/components/roles/role-template-filter-combobox'
import { RoleUsersSheet } from '@/components/roles/role-users-sheet'
import { RolesGuideButton } from '@/components/roles/roles-guide-button'
import { RolesDataTable } from '@/components/roles/roles-data-table'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { useSrsMe } from '@/lib/auth/use-srs-me'
import { useFilters } from '@/lib/filter-context'
import {
  canEditRoles,
  canManageRoleTemplates,
  canViewRoleUsers,
  canViewRoles,
} from '@/lib/auth/roles-permissions'
import { useTranslation } from '@/lib/i18n/locale-context'
import type { RoleListRow } from '@/lib/roles/roles-types'

export default function RolesPage() {
  const { t } = useTranslation()
  const { user, loading, hasPermission } = useSrsMe()

  const canView = canViewRoles(hasPermission, user?.isSystemAdmin)
  const canEdit = canEditRoles(hasPermission, user?.isSystemAdmin)
  const canViewUsers = canViewRoleUsers(hasPermission, user?.isSystemAdmin)
  const canManageTemplates = canManageRoleTemplates(hasPermission, user?.isSystemAdmin)

  const [typeFilter, setTypeFilter] = useState('')
  const [templateFilter, setTemplateFilter] = useState<RoleTemplateFilterOption | null>(null)
  const [parentFilter, setParentFilter] = useState<RoleParentOption | null>(null)
  const [showInactive, setShowInactive] = useState(false)
  // Prendido por defecto: con un dealer elegido se ven también los roles de toda la compañía; el switch queda para
  // ocultarlos (reunión con Juan 18/11, tema 11).
  const [includeNoDealer, setIncludeNoDealer] = useState(true)
  const { selectedDealers } = useFilters()
  const hasDealer = selectedDealers.length > 0
  const [permRole, setPermRole] = useState<RoleListRow | null>(null)
  const [permOpen, setPermOpen] = useState(false)
  const [formRole, setFormRole] = useState<RoleListRow | null>(null)
  const [formOpen, setFormOpen] = useState(false)
  const [pondRole, setPondRole] = useState<RoleListRow | null>(null)
  const [pondOpen, setPondOpen] = useState(false)
  const [usersRole, setUsersRole] = useState<RoleListRow | null>(null)
  const [usersOpen, setUsersOpen] = useState(false)
  const [activityRole, setActivityRole] = useState<RoleListRow | null>(null)
  const [activityOpen, setActivityOpen] = useState(false)
  const [servicesRole, setServicesRole] = useState<RoleListRow | null>(null)
  const [servicesOpen, setServicesOpen] = useState(false)
  const [assignRole, setAssignRole] = useState<RoleListRow | null>(null)
  const [assignOpen, setAssignOpen] = useState(false)

  const onAssignTemplate = useCallback((role: RoleListRow) => {
    if (role.idTemplate) return
    setAssignRole(role)
    setAssignOpen(true)
  }, [])

  const onOpenPermissions = useCallback((role: RoleListRow) => {
    setPermRole(role)
    setPermOpen(true)
  }, [])

  const onEdit = useCallback((role: RoleListRow) => {
    setFormRole(role)
    setFormOpen(true)
  }, [])

  const onAdd = useCallback(() => {
    setFormRole(null)
    setFormOpen(true)
  }, [])

  const onAccessLevel = useCallback((role: RoleListRow) => {
    if (role.idTemplate) return
    setPondRole(role)
    setPondOpen(true)
  }, [])

  const onViewUsers = useCallback((role: RoleListRow) => {
    setUsersRole(role)
    setUsersOpen(true)
  }, [])

  const onViewActivity = useCallback((role: RoleListRow) => {
    setActivityRole(role)
    setActivityOpen(true)
  }, [])

  const onOpenServices = useCallback((role: RoleListRow) => {
    setServicesRole(role)
    setServicesOpen(true)
  }, [])

  // Los filtros que se apartan de cómo entra la pantalla, como chips del panel «Filters».
  const filterChips: FilterPanelChip[] = [
    ...(typeFilter
      ? [
          {
            key: 'type',
            label: `${t('roles.type')}: ${typeFilter === '1' ? t('roles.typeInternal') : t('roles.typeExternal')}`,
            onRemove: () => setTypeFilter(''),
          },
        ]
      : []),
    ...(templateFilter
      ? [{ key: 'template', label: `${t('roles.basedOnFilter')}: ${templateFilter.nombre}`, onRemove: () => setTemplateFilter(null) }]
      : []),
    ...(parentFilter
      ? [{ key: 'parent', label: `${t('roles.parentRole')}: ${parentFilter.nombre}`, onRemove: () => setParentFilter(null) }]
      : []),
    ...(showInactive ? [{ key: 'inactive', label: t('roles.showInactive'), onRemove: () => setShowInactive(false) }] : []),
    ...(hasDealer && !includeNoDealer
      ? [{ key: 'noDealer', label: t('roles.includeNoDealerOff'), onRemove: () => setIncludeNoDealer(true) }]
      : []),
  ]
  const clearFilters = () => {
    setTypeFilter('')
    setTemplateFilter(null)
    setParentFilter(null)
    setShowInactive(false)
    setIncludeNoDealer(true)
  }

  if (!loading && !canView) {
    return <AccessDenied message={t('roles.noAccess')} />
  }

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <PageHeading
        icon={<Shield className="size-5 text-white" />}
        title={t('roles.title')}
        subtitle={t('roles.subtitle')}
        actions={
          <>
            <RolesGuideButton />
            {canEdit ? (
              <Button type="button" size="sm" className="gap-1.5" onClick={onAdd}>
                <Plus className="size-4" />
                {t('roles.addRole')}
              </Button>
            ) : null}
          </>
        }
      />

      {/* Los filtros en el panel común «Filters», como Invoices y WO to be Billed: ningún campo suelto sobre el fondo
          (regla `.cursor/rules/filtros-dentro-de-una-tarjeta.mdc`, 29/11/2026). */}
      <FilterPanel storageKey="roles-filters-open" chips={filterChips} onClearAll={clearFilters}>
        <div className="space-y-3">
          <div className="grid grid-cols-1 items-start gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <div className="min-w-0 space-y-1">
              <Label htmlFor="roles-type" className={FILTER_FIELD_LABEL}>
                {t('roles.type')}
              </Label>
              <Select
                value={typeFilter || 'all'}
                onValueChange={(v) => setTypeFilter(v === 'all' ? '' : v)}
              >
                <SelectTrigger id="roles-type" className="h-9 w-full">
                  <SelectValue placeholder={t('roles.typeAll')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('roles.typeAll')}</SelectItem>
                  <SelectItem value="1">{t('roles.typeInternal')}</SelectItem>
                  <SelectItem value="2">{t('roles.typeExternal')}</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="min-w-0 space-y-1">
              <Label className={FILTER_FIELD_LABEL}>{t('roles.basedOnFilter')}</Label>
              <RoleTemplateFilterCombobox
                value={templateFilter}
                onChange={setTemplateFilter}
                enabled={!loading && canView}
                withPresenceOptions
              />
            </div>

            <div className="min-w-0 space-y-1">
              <Label className={FILTER_FIELD_LABEL}>{t('roles.parentRole')}</Label>
              <RoleParentCombobox
                value={parentFilter}
                onChange={setParentFilter}
                enabled={!loading && canView}
                placeholder={t('roles.parentRoleFilterAll')}
                compact
                withPresenceOptions
              />
            </div>
          </div>

          {/* Los switches en su fila, debajo de los campos, como en Checks y WO to be Billed. */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border/60 pt-3">
            <div className="flex items-center gap-2">
              <Switch
                id="roles-inactive"
                checked={showInactive}
                onCheckedChange={setShowInactive}
              />
              <Label htmlFor="roles-inactive" className="text-sm font-normal">
                {t('roles.showInactive')}
              </Label>
            </div>

            {hasDealer ? (
              <div className="flex items-center gap-2">
                <Switch
                  id="roles-include-no-dealer"
                  checked={includeNoDealer}
                  onCheckedChange={setIncludeNoDealer}
                />
                <Label htmlFor="roles-include-no-dealer" className="text-sm font-normal">
                  {t('roles.includeNoDealer')}
                </Label>
              </div>
            ) : null}
          </div>
        </div>
      </FilterPanel>

      <RolesDataTable
        typeFilter={typeFilter}
        idTemplate={templateFilter?.id ?? null}
        idRolParent={parentFilter?.id ?? null}
        showInactive={showInactive}
        includeNoDealer={includeNoDealer}
        enabled={!loading && canView}
        canEdit={canEdit}
        canViewUsers={canViewUsers}
        canManageTemplates={canManageTemplates}
        onOpenPermissions={onOpenPermissions}
        onEdit={onEdit}
        onAssignTemplate={onAssignTemplate}
        onAccessLevel={onAccessLevel}
        onViewUsers={onViewUsers}
        onViewActivity={onViewActivity}
        onOpenServices={onOpenServices}
      />

      <RolePermissionsSheet
        role={permRole}
        open={permOpen}
        onOpenChange={setPermOpen}
        canEdit={canEdit && !permRole?.idTemplate}
      />

      <RoleFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        role={formRole}
        isCompanyTypeCompany={Boolean(user?.isCompanyTypeCompany)}
        loggedDealerId={user?.idDealer ?? null}
      />

      <AccessLevelDialog open={pondOpen} onOpenChange={setPondOpen} role={pondRole} />

      <AssignTemplateDialog open={assignOpen} onOpenChange={setAssignOpen} role={assignRole} />

      <RoleUsersSheet role={usersRole} open={usersOpen} onOpenChange={setUsersOpen} />

      <RoleServicesSheet role={servicesRole} open={servicesOpen} onOpenChange={setServicesOpen} />

      <RoleActivityPanel
        role={activityRole}
        open={activityOpen}
        onOpenChange={setActivityOpen}
      />
    </div>
  )
}
