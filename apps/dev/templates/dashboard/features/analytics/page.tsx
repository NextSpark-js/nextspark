'use client'

import { FeatureGate } from '@nextsparkjs/core/components/billing/FeatureGate'
import { FeaturePlaceholder } from '@nextsparkjs/core/components/billing/FeaturePlaceholder'
import { BarChart3 } from 'lucide-react'
import { useTranslations } from 'next-intl'

function AdvancedAnalyticsPage() {
  const t = useTranslations('features')

  return (
    <div data-cy="feature-analytics-page">
      <FeatureGate
        feature="advanced_analytics"
        fallback={
          <FeaturePlaceholder
            feature="advanced_analytics"
            icon={<BarChart3 className="h-8 w-8" />}
            benefits={[
              t('analytics.benefit1'),
              t('analytics.benefit2'),
              t('analytics.benefit3'),
            ]}
          />
        }
      >
        {/* The plan has the feature: a demo of what a gated page shows */}
        <div data-cy="analytics-content">
          <h1 className="text-2xl font-bold">{t('analytics.title')}</h1>
          <p className="text-muted-foreground mt-2">{t('analytics.demo')}</p>
        </div>
      </FeatureGate>
    </div>
  )
}

export default AdvancedAnalyticsPage
