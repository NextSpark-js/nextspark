
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'

// Default public page component  
async function DefaultPublicPage() {
  const t = await getPublicTranslations('public.defaultPage')
  return (
    <main className="min-h-screen bg-muted p-8">
      <div className="max-w-4xl mx-auto">
        <div className="bg-card text-card-foreground rounded-lg shadow-md p-8 text-center">
          <h1 className="text-3xl font-bold text-foreground mb-4">
            {t('title')}
          </h1>
          <p className="text-muted-foreground mb-6">
            {t('description')}
          </p>
          <div className="bg-blue-50 dark:bg-blue-500/10 border border-blue-200 dark:border-blue-500/30 rounded-lg p-4">
            <p className="text-blue-800 dark:text-blue-200 font-medium">
              {t('template')}
            </p>
            <p className="text-sm text-blue-600 dark:text-blue-300 mt-1">
              {t('path', { path: 'app/public/page.tsx' })}
            </p>
          </div>
        </div>
      </div>
    </main>
  )
}

// Export the resolved component (theme override or default)
export default DefaultPublicPage