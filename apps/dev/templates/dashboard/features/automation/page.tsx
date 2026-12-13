'use client'

import { FeatureGate } from '@nextsparkjs/core/components/billing/FeatureGate'
import { FeaturePlaceholder } from '@nextsparkjs/core/components/billing/FeaturePlaceholder'
import { Zap } from 'lucide-react'
import { useTranslations } from 'next-intl'

function TaskAutomationPage() {
  const t = useTranslations('features')

  return (
    <div data-cy="feature-automation-page">
      <FeatureGate
        feature="task_automation"
        fallback={
          <FeaturePlaceholder
            feature="task_automation"
            icon={<Zap className="h-8 w-8" />}
            benefits={[
              t('automation.benefit1'),
              t('automation.benefit2'),
              t('automation.benefit3'),
            ]}
          />
        }
      >
        {/* The plan has the feature: a demo of what a gated page shows */}
        <div data-cy="automation-content">
          <h1 className="text-2xl font-bold">{t('automation.title')}</h1>
          <p className="text-muted-foreground mt-2">{t('automation.demo')}</p>
        </div>
      </FeatureGate>
    </div>
  )
}

export default TaskAutomationPage
