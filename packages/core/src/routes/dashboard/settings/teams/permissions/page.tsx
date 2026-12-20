import { Suspense } from 'react'
import { useTranslations } from 'next-intl'
import { getLocale, getTranslations } from 'next-intl/server'
import { PermissionsMatrix } from '@nextsparkjs/core/components/permissions'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@nextsparkjs/core/components/ui/tabs'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card'
// Use PermissionService which reads from the build-time generated registry
import { PermissionService } from '@nextsparkjs/core/lib/services/permission.service'
import { ENTITY_REGISTRY } from '@nextsparkjs/registries/entity-registry'
import { localizePermissionTexts } from '@nextsparkjs/core/lib/permissions/permission-texts'

/**
 * Team Permissions Page
 *
 * Displays a visual permissions matrix showing what each team role can do.
 * Organized by categories with tabs for easy navigation.
 */
async function TeamPermissions() {
  const [t, root, locale] = await Promise.all([getTranslations('permissions'), getTranslations(), getLocale()])

  // Get all unique categories from registry
  const categories = PermissionService.getCategories()
  // The texts of the permissions are resolved here, on the server, where the whole catalog is (#596), as the superadmin matrix does (#553)
  const texts = localizePermissionTexts(root, PermissionService.getMatrix().permissions, { locale, entities: Object.keys(ENTITY_REGISTRY), core: true })

  return (
    <div className="space-y-6" data-cy="team-permissions-page">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="text-muted-foreground">{t('description')}</p>
      </div>

      {/* Info Card with Role Overview */}
      <Card>
        <CardHeader>
          <CardTitle>{t('rolesOverview')}</CardTitle>
          <CardDescription>{t('rolesOverviewDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-4">
            <RoleCard role="owner" />
            <RoleCard role="admin" />
            <RoleCard role="member" />
            <RoleCard role="viewer" />
          </div>
        </CardContent>
      </Card>

      {/* Permissions Matrix with Tabs */}
      <Tabs defaultValue="all" className="space-y-4">
        <TabsList className="h-auto max-w-full flex-wrap justify-start">
          <TabsTrigger value="all" data-cy="tab-all">
            {t('allPermissions')}
          </TabsTrigger>
          {categories.map(cat => (
            <TabsTrigger key={cat} value={cat} data-cy={`tab-${cat.toLowerCase()}`}>
              {texts.categories[cat] ?? cat}
            </TabsTrigger>
          ))}
        </TabsList>

        <TabsContent value="all">
          <PermissionsMatrix texts={texts} />
        </TabsContent>

        {categories.map(cat => (
          <TabsContent key={cat} value={cat}>
            <PermissionsMatrix category={cat} texts={texts} />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  )
}

/**
 * RoleCard component
 *
 * Displays a visual card for each team role with color coding
 */
function RoleCard({ role }: { role: 'owner' | 'admin' | 'member' | 'viewer' }) {
  const t = useTranslations('permissions')

  const roleColors = {
    owner: 'border-purple-200 bg-purple-50 dark:border-purple-800 dark:bg-purple-900/20',
    admin: 'border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-900/20',
    member: 'border-green-200 bg-green-50 dark:border-green-800 dark:bg-green-900/20',
    viewer: 'border-gray-200 bg-gray-50 dark:border-gray-700 dark:bg-gray-800/20',
  }

  return (
    <div className={`rounded-lg border p-4 ${roleColors[role]}`} data-cy={`role-card-${role}`}>
      <h3 className="font-semibold">{t(`roles.${role}.title`)}</h3>
      <p className="text-sm text-muted-foreground">{t(`roles.${role}.description`)}</p>
    </div>
  )
}

// The texts are read behind a boundary of their own (the catalog loads the project's messages at request time), so the
// page's shell does not wait for them and `pnpm dev` does not report a blocking route (#678)
function TeamPermissionsPage() {
  return (
    <Suspense fallback={null}>
      <TeamPermissions />
    </Suspense>
  )
}

export default TeamPermissionsPage
