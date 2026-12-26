'use client'

import Link from 'next/link'
import { useState, useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { Alert, AlertDescription, AlertTitle } from '@nextsparkjs/core/components/ui/alert'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card'
import { Badge } from '@nextsparkjs/core/components/ui/badge'
import { Separator } from '@nextsparkjs/core/components/ui/separator'
import {
  CreditCard,
  Calendar,
  AlertCircle,
  Check,
  Crown
} from 'lucide-react'
import { sel } from '@nextsparkjs/core/lib/selectors'
import { useTranslations } from 'next-intl'
import { useInvoices } from '@nextsparkjs/core/hooks/useInvoices'
import { useSubscription } from '@nextsparkjs/core/hooks/useSubscription'
import { InvoicesTable, UsageBar } from '@nextsparkjs/core/components/billing'
import { ManageBillingButton } from '@nextsparkjs/core/components/billing/ManageBillingButton'
import { isBillingGatewayDisabled } from '@nextsparkjs/core/lib/billing/provider-mode'
import { BILLING_REGISTRY } from '@nextsparkjs/registries/billing-registry'
import { usePermission } from '@nextsparkjs/core/lib/permissions/hooks'
import { useTeam } from '@nextsparkjs/core/hooks/useTeam'
import type { Permission } from '@nextsparkjs/core/lib/permissions/types'

function BillingPage() {
  const router = useRouter()
  const canAccessBilling = usePermission('settings.billing' as Permission)
  // The portal asks for it: a role that only reads the page is sent to the owner instead
  const canManageBilling = usePermission('team.billing.manage')
  // usePermission is false until the team is chosen, so a redirect waits for it
  const { isReady: teamReady } = useTeam()
  const canViewSubscription = usePermission('team.billing.view')
  const { planSlug, plan, subscription, isActive, isPastDue, isReady, error } = useSubscription()
  // The paid model (`defaultPlan: null`): a team has no plan until it pays, so there is no usage to show, only a plan to choose
  const paidModel = BILLING_REGISTRY.defaultPlan === null
  const noPlan = paidModel && BILLING_REGISTRY.plans.length > 0 && canViewSubscription && isReady && !error && !planSlug
  // Without a payment gateway (provider: 'none') there is no checkout and no payment method to add
  const hasGateway = !isBillingGatewayDisabled()
  // A team that has paid before has its card and invoices in the provider's portal
  const hasBillingAccount = !!subscription?.externalCustomerId
  const limitSlugs = Object.keys(BILLING_REGISTRY.limits)
  // Features of the current plan, as the pricing table lists them: the config's features the plan includes ('*' is all)
  const planConfig = BILLING_REGISTRY.plans.find(p => p.slug === planSlug)
  const planFeatures = Object.keys(BILLING_REGISTRY.features).filter(
    slug => planConfig?.features.includes('*') || planConfig?.features.includes(slug)
  )
  const [statusMessage, setStatusMessage] = useState('')
  const [invoicesLimit, setInvoicesLimit] = useState(3)
  const t = useTranslations('settings')
  const tb = useTranslations('billing')
  // A plan that exists only in the database has no message: use its name from the API, else its slug
  const planName = planSlug ? (tb.has(`plans.${planSlug}.name`) ? tb(`plans.${planSlug}.name`) : (plan?.name ?? planSlug)) : ''

  // Fetch invoices for current team (must be before early return). Without the permission the route answers 403,
  // so nothing is requested until the permission is there.
  const {
    data: invoicesData,
    isLoading: invoicesLoading,
  } = useInvoices({
    limit: invoicesLimit,
    offset: 0,
    enabled: canAccessBilling,
  })

  const totalInvoices = invoicesData?.info?.total ?? 0
  const hasMoreInvoices = (invoicesData?.data?.length ?? 0) < totalInvoices

  const handleUpgrade = useCallback(() => {
    setStatusMessage(t('billing.messages.upgradeRedirect'))
  }, [t])

  const handleAddPayment = useCallback(() => {
    setStatusMessage(t('billing.messages.addPaymentForm'))
  }, [t])

  const handleLoadMoreInvoices = useCallback(() => {
    setInvoicesLimit(prev => prev + 10)
  }, [])

  // Redirect if user doesn't have billing permission
  useEffect(() => {
    if (teamReady && !canAccessBilling) {
      router.replace('/dashboard/settings')
    }
  }, [teamReady, canAccessBilling, router])

  // Show nothing while checking permissions or redirecting
  if (!canAccessBilling) {
    return null
  }

  return (
    <>
      {/* MANDATORY: Screen reader announcements */}
      <div
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {statusMessage}
      </div>

      <div
        className="max-w-4xl"
        data-cy={sel('settings.billing.container')}
      >
        <div className="space-y-6">
          {/* Header */}
          <header data-cy={sel('settings.billing.header')}>
            <h1
              className="text-2xl font-bold"
              id="billing-heading"
            >
              {t('billing.title')}
            </h1>
            <p className="text-muted-foreground mt-1">
              {t('billing.description')}
            </p>
          </header>

        {hasGateway && isPastDue && (
          <Alert variant="destructive" data-cy="billing-past-due">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            <AlertTitle>{t('billing.pastDue.title')}</AlertTitle>
            <AlertDescription>
              <p>{t(canManageBilling ? 'billing.pastDue.description' : 'billing.pastDue.askOwner')}</p>
              <ManageBillingButton className="mt-2 text-foreground" />
            </AlertDescription>
          </Alert>
        )}

        {/* Current Plan */}
        <Card className="mb-8">
          <CardHeader>
            <div className="flex items-center justify-between">
              <div>
                <CardTitle className="flex items-center gap-2">
                  <Crown className="h-5 w-5 text-yellow-500" />
                  {t('billing.currentPlan.title')}
                </CardTitle>
                <CardDescription>
                  {t('billing.currentPlan.description')}
                </CardDescription>
              </div>
              {(planSlug || noPlan || !paidModel) && (
                <Badge variant={isActive ? 'default' : 'secondary'} className="shrink-0 whitespace-nowrap" data-cy={sel('settings.billing.currentPlan.name')}>
                  {planSlug ? planName : t(noPlan ? 'billing.noPlan.badge' : 'billing.currentPlan.free')}
                </Badge>
              )}
            </div>
          </CardHeader>
          <CardContent>
            <div className="space-y-6">
              {noPlan ? null : limitSlugs.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-4">{tb('usage.noLimits')}</p>
              ) : (
                <div className="grid gap-4 md:grid-cols-3">
                  {limitSlugs.map(slug => (
                    <div key={slug} className="p-4 rounded-lg bg-muted/50 space-y-2" data-cy={`billing-usage-${slug}`}>
                      <div className="text-sm font-medium">{tb(`limits.${slug}`)}</div>
                      <UsageBar limitSlug={slug} />
                    </div>
                  ))}
                </div>
              )}

              {(hasGateway || noPlan) && (
                <>
                  {!noPlan && <Separator />}

                  <div className="flex flex-wrap justify-between items-center gap-4">
                    <div>
                      <h4 className="font-medium">{t(noPlan ? 'billing.noPlan.title' : 'billing.upgrade.title')}</h4>
                      {hasGateway && (
                        <p className="text-sm text-muted-foreground">
                          {t(!noPlan ? 'billing.upgrade.description' : canManageBilling ? 'billing.noPlan.description' : 'billing.noPlan.askOwner')}
                        </p>
                      )}
                    </div>
                    {hasGateway && (
                      <Link href="/dashboard/settings/plans">
                        <Button
                          onClick={handleUpgrade}
                          data-cy={sel('settings.billing.currentPlan.upgradeButton')}
                        >
                          {t(noPlan ? 'billing.noPlan.button' : 'billing.upgrade.button')}
                        </Button>
                      </Link>
                    )}
                  </div>
                </>
              )}
            </div>
          </CardContent>
        </Card>

        {/* Billing History - Full Width */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Calendar className="h-5 w-5" />
              {t('billing.billingHistory.title')}
            </CardTitle>
            <CardDescription>
              {t('billing.billingHistory.description')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <InvoicesTable
              invoices={invoicesData?.data ?? []}
              isLoading={invoicesLoading}
              total={totalInvoices}
              limit={totalInvoices} // Pass total to disable internal pagination
              offset={0}
              onPageChange={() => {}} // No-op, we use load more instead
            />
            {hasMoreInvoices && !invoicesLoading && (
              <div className="flex justify-center mt-4">
                <Button
                  variant="outline"
                  onClick={handleLoadMoreInvoices}
                  data-cy={sel('settings.billing.invoices.loadMoreButton')}
                >
                  {t('billing.invoices.loadMore')}
                </Button>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Payment Method - Full Width. Without a plan the card is entered at checkout */}
        {hasGateway && !noPlan && (
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <CreditCard className="h-5 w-5" />
                {t('billing.paymentMethod.title')}
              </CardTitle>
              <CardDescription>
                {t('billing.paymentMethod.description')}
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex flex-wrap items-center justify-between gap-4 p-4 rounded-lg bg-muted/50">
                <div className="flex items-center gap-3">
                  <AlertCircle className="h-5 w-5 text-muted-foreground" aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium">
                      {t(hasBillingAccount ? 'billing.paymentMethod.managed' : 'billing.paymentMethod.noMethod')}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t(!hasBillingAccount ? 'billing.paymentMethod.addCard' : canManageBilling ? 'billing.paymentMethod.managedDescription' : 'billing.paymentMethod.managedByOwner')}
                    </p>
                  </div>
                </div>
                {hasBillingAccount ? (
                  <ManageBillingButton />
                ) : (
                  <Button
                    variant="outline"
                    onClick={handleAddPayment}
                    data-cy={sel('settings.billing.paymentMethod.addButton')}
                  >
                    <CreditCard className="mr-2 h-4 w-4" aria-hidden="true" />
                    {t('billing.paymentMethod.addButton')}
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Plan Features */}
        {planFeatures.length > 0 && (
        <Card className="mt-8">
          <CardHeader>
            <CardTitle>{t('billing.features.title', { plan: planName })}</CardTitle>
            <CardDescription>
              {t('billing.features.description')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 md:grid-cols-2">
              {planFeatures.map(slug => (
                <div key={slug} className="flex items-center gap-3" data-cy={`billing-feature-${slug}`}>
                  <Check className="h-4 w-4 text-green-500" />
                  <span className="text-sm">{tb(`features.${slug}`)}</span>
                </div>
              ))}
            </div>

            {hasGateway && (
              <>
                <Separator className="my-6" />

                <div className="flex flex-wrap justify-between items-center gap-4">
                  <div>
                    <h4 className="font-medium">{t('billing.upgrade.ready')}</h4>
                    <p className="text-sm text-muted-foreground">
                      {t('billing.upgrade.explore')}
                    </p>
                  </div>
                  <Link href="/dashboard/settings/plans">
                    <Button variant="outline">
                      {t('billing.upgrade.viewPricing')}
                    </Button>
                  </Link>
                </div>
              </>
            )}
          </CardContent>
          </Card>
        )}
        </div>
      </div>
    </>
  )
}

export default BillingPage