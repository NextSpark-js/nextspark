import { getTranslations } from 'next-intl/server'
import { Card, CardContent, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card'
import { cn } from '@nextsparkjs/core/lib/utils'
import { CheckCircle, Plus, Pencil, type LucideIcon } from 'lucide-react'

interface ActivityItem {
  id: string
  action: 'created' | 'completed' | 'updated'
}

// Sample activity: the task and the time of each item are in the `analytics` catalog (activity.items.<id>), so they follow the language
const recentActivities: ActivityItem[] = [
  { id: '1', action: 'completed' },
  { id: '2', action: 'created' },
  { id: '3', action: 'updated' },
  { id: '4', action: 'completed' },
  { id: '5', action: 'created' },
  { id: '6', action: 'completed' },
]

const actionConfig: Record<ActivityItem['action'], { icon: LucideIcon; color: string }> = {
  completed: {
    icon: CheckCircle,
    color: 'text-green-600 dark:text-green-400 bg-green-100 dark:bg-green-900/30',
  },
  created: {
    icon: Plus,
    color: 'text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/30',
  },
  updated: {
    icon: Pencil,
    color: 'text-orange-600 dark:text-orange-400 bg-orange-100 dark:bg-orange-900/30',
  },
}

export async function RecentActivity() {
  const t = await getTranslations('analytics')

  return (
    <Card data-cy="recent-activity">
      <CardHeader>
        <CardTitle>{t('activity.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="space-y-4">
          {recentActivities.map((activity) => {
            const config = actionConfig[activity.action]
            const Icon = config.icon

            return (
              <div
                key={activity.id}
                className="flex items-start gap-3"
                data-cy="activity-item"
              >
                <div className={cn('p-1.5 rounded-full', config.color)}>
                  <Icon className="h-3 w-3" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-sm font-medium leading-tight truncate">
                    {t(`activity.items.${activity.id}.task`)}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t(`activity.actions.${activity.action}`)} - {t(`activity.items.${activity.id}.time`)}
                  </p>
                </div>
              </div>
            )
          })}
        </div>
      </CardContent>
    </Card>
  )
}
