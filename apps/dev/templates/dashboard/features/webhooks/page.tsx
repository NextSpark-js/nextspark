'use client'

import { FeatureGate } from '@nextsparkjs/core/components/billing/FeatureGate'
import { FeaturePlaceholder } from '@nextsparkjs/core/components/billing/FeaturePlaceholder'
import { Webhook } from 'lucide-react'
import { useTranslations } from 'next-intl'

function WebhooksPage() {
  const t = useTranslations('features')

  return (
    <div data-cy="feature-webhooks-page">
      <FeatureGate
        feature="webhooks"
        fallback={
          <FeaturePlaceholder
            feature="webhooks"
            icon={<Webhook className="h-8 w-8" />}
            benefits={[
              t('webhooks.benefit1'),
              t('webhooks.benefit2'),
              t('webhooks.benefit3'),
            ]}
          />
        }
      >
        {/* The plan has the feature: a demo of what a gated page shows */}
        <div data-cy="webhooks-content">
          <h1 className="text-2xl font-bold">{t('webhooks.title')}</h1>
          <p className="text-muted-foreground mt-2">{t('webhooks.demo')}</p>
        </div>
      </FeatureGate>
    </div>
  )
}

export default WebhooksPage
