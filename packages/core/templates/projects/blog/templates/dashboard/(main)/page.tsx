'use client'

/**
 * Blog Theme - Editorial Dashboard Home
 *
 * Simplified dashboard focused on content creation with:
 * - Quick stats (total posts, drafts, published)
 * - Recent posts list
 * - Quick actions (write post, view blog)
 */

import { useLocale, useTranslations } from 'next-intl'
import { useUserProfile } from '@nextsparkjs/core/hooks/useUserProfile'
import { useTeamContext } from '@nextsparkjs/core/contexts/TeamContext'
import { useRouter } from 'next/navigation'
import { useEffect, useState } from 'react'
import Link from 'next/link'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card'
import { cn } from '@nextsparkjs/core/lib/utils'
import {
  Loader2,
  FileText,
  FilePen,
  CheckCircle,
  Clock,
  Plus,
  ExternalLink,
  ArrowRight,
  PenLine,
  Eye,
  MoreHorizontal
} from 'lucide-react'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'

interface PostStats {
  total: number
  published: number
  drafts: number
}

interface RecentPost {
  id: string
  title: string
  slug: string
  status: string
  createdAt: string
  updatedAt: string
}

async function fetchPosts(teamId: string): Promise<{ stats: PostStats; recent: RecentPost[] }> {
  try {
    const headers: HeadersInit = { 'Content-Type': 'application/json', 'x-team-id': teamId }

    // Fetch all posts to get stats
    const response = await fetch(withBasePath('/api/v1/posts?limit=100&sortBy=updatedAt&sortOrder=desc'), {
      credentials: 'include',
      headers,
    })

    if (!response.ok) {
      throw new Error('Failed to fetch posts')
    }

    const result = await response.json()
    const posts: RecentPost[] = result.data || []

    const stats: PostStats = {
      total: posts.length,
      published: posts.filter((p) => p.status === 'published').length,
      drafts: posts.filter((p) => p.status === 'draft').length
    }

    const recent = posts.slice(0, 5)

    return { stats, recent }
  } catch (error) {
    console.error('Error fetching posts:', error)
    return {
      stats: { total: 0, published: 0, drafts: 0 },
      recent: []
    }
  }
}

const DAY = 24 * 60 * 60 * 1000
// the largest unit that fits the age, down to the minute
const UNITS = [['day', DAY], ['hour', DAY / 24], ['minute', DAY / 24 / 60]] as const

function formatDate(dateString: string, locale: string): string {
  const date = new Date(dateString)
  const diffMs = Date.now() - date.getTime()

  if (diffMs >= 7 * DAY || diffMs < 0) {
    return date.toLocaleDateString(locale, { month: 'short', day: 'numeric' })
  }
  // the words come from the browser's own data for the locale: no catalog key per unit
  const [unit, size] = UNITS.find(([, size]) => diffMs >= size) ?? UNITS[2]
  return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-Math.floor(diffMs / size), unit)
}

export default function BlogDashboardPage() {
  const locale = useLocale()
  const t = useTranslations('posts.dashboard.home')
  // the words the posts list already has
  const tPosts = useTranslations('posts.dashboard.posts')
  const { user, isLoading: userLoading } = useUserProfile()
  const router = useRouter()
  const teamId = useTeamContext().currentTeam?.id
  const [stats, setStats] = useState<PostStats>({ total: 0, published: 0, drafts: 0 })
  const [recentPosts, setRecentPosts] = useState<RecentPost[]>([])
  const [dataLoading, setDataLoading] = useState(true)

  useEffect(() => {
    if (!userLoading && !user) {
      router.push('/login')
    }
  }, [user, userLoading, router])

  useEffect(() => {
    async function loadData() {
      setDataLoading(true)
      const { stats, recent } = await fetchPosts(teamId!)
      setStats(stats)
      setRecentPosts(recent)
      setDataLoading(false)
    }

    // The team comes from the team provider, which resolves it after the first render: a request sent before it
    // has no team and the API answers 400
    if (user && teamId) {
      loadData()
    }
  }, [user, teamId])

  if (userLoading) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!user) {
    return null
  }

  const hour = new Date().getHours()
  const greeting = t(hour < 12 ? 'greetingMorning' : hour < 18 ? 'greetingAfternoon' : 'greetingEvening', { name: user.firstName || t('writerFallback') })

  return (
    <div className="py-8 px-4 sm:px-6 lg:px-8">
      <div className="max-w-5xl mx-auto space-y-8">
        {/* Header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold">
              {greeting}
            </h1>
            <p className="text-muted-foreground mt-1">
              {t('subtitle')}
            </p>
          </div>
          <div className="flex gap-3">
            <Link href="/" target="_blank">
              <Button variant="outline" size="sm">
                <ExternalLink className="h-4 w-4 mr-2" />
                {t('viewBlog')}
              </Button>
            </Link>
            <Link href="/dashboard/posts/create">
              <Button size="sm">
                <Plus className="h-4 w-4 mr-2" />
                {tPosts('newPost')}
              </Button>
            </Link>
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid gap-4 md:grid-cols-3">
          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {t('stats.total')}
              </CardTitle>
              <FileText className="h-4 w-4 text-muted-foreground" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold">
                {dataLoading ? '-' : stats.total}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {t('stats.totalHint')}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {t('stats.published')}
              </CardTitle>
              <CheckCircle className="h-4 w-4 text-green-500" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-green-600">
                {dataLoading ? '-' : stats.published}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {t('stats.publishedHint')}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                {t('stats.drafts')}
              </CardTitle>
              <FilePen className="h-4 w-4 text-amber-500" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-amber-600">
                {dataLoading ? '-' : stats.drafts}
              </div>
              <p className="text-xs text-muted-foreground mt-1">
                {t('stats.draftsHint')}
              </p>
            </CardContent>
          </Card>
        </div>

        {/* Recent Posts */}
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <div>
              <CardTitle>{t('recent.title')}</CardTitle>
              <CardDescription>
                {t('recent.description')}
              </CardDescription>
            </div>
            <Link href="/dashboard/posts">
              <Button variant="ghost" size="sm">
                {t('recent.viewAll')}
                <ArrowRight className="h-4 w-4 ml-1" />
              </Button>
            </Link>
          </CardHeader>
          <CardContent>
            {dataLoading ? (
              <div className="flex items-center justify-center py-8">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            ) : recentPosts.length === 0 ? (
              <div className="text-center py-8">
                <PenLine className="h-12 w-12 text-muted-foreground/50 mx-auto mb-4" />
                <h3 className="font-medium mb-2">{t('recent.emptyTitle')}</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  {t('recent.emptyDescription')}
                </p>
                <Link href="/dashboard/posts/create">
                  <Button>
                    <Plus className="h-4 w-4 mr-2" />
                    {t('recent.create')}
                  </Button>
                </Link>
              </div>
            ) : (
              <div className="space-y-1">
                {recentPosts.map((post) => (
                  <div
                    key={post.id}
                    className="flex items-center justify-between p-3 rounded-lg hover:bg-muted/50 transition-colors group cursor-pointer"
                    onClick={() => router.push(`/dashboard/posts/${post.id}/edit`)}
                  >
                    <div className="flex-1 min-w-0">
                      <h4 className="font-medium text-sm truncate group-hover:text-primary transition-colors">
                        {post.title || tPosts('untitled')}
                      </h4>
                      <div className="flex items-center gap-2 mt-1">
                        <span
                          className={cn(
                            'inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium border',
                            post.status === 'published'
                              ? 'bg-green-500/15 text-green-700 border-green-500/20 dark:bg-green-500/20 dark:text-green-400 dark:border-green-500/30'
                              : 'bg-amber-500/15 text-amber-700 border-amber-500/20 dark:bg-amber-500/20 dark:text-amber-400 dark:border-amber-500/30'
                          )}
                        >
                          {post.status === 'published' ? (
                            <>
                              <CheckCircle className="h-3 w-3 mr-1" />
                              {tPosts('status.published')}
                            </>
                          ) : (
                            <>
                              <Clock className="h-3 w-3 mr-1" />
                              {tPosts('status.draft')}
                            </>
                          )}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {t('recent.updated', { when: formatDate(post.updatedAt, locale) })}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                      {post.status === 'published' && (
                        <Link
                          href={`/posts/${post.slug}`}
                          target="_blank"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <Button variant="ghost" size="icon" className="h-8 w-8">
                            <Eye className="h-4 w-4" />
                          </Button>
                        </Link>
                      )}
                      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={(e) => e.stopPropagation()}>
                        <MoreHorizontal className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Quick Actions */}
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => router.push('/dashboard/posts/create')}>
            <CardContent className="flex items-center gap-4 p-6">
              <div className="h-12 w-12 rounded-full bg-primary/10 flex items-center justify-center">
                <PenLine className="h-6 w-6 text-primary" />
              </div>
              <div>
                <h3 className="font-semibold">{t('quick.writeTitle')}</h3>
                <p className="text-sm text-muted-foreground">
                  {t('quick.writeDescription')}
                </p>
              </div>
            </CardContent>
          </Card>

          <Card className="cursor-pointer hover:shadow-md transition-shadow" onClick={() => router.push('/dashboard/posts')}>
            <CardContent className="flex items-center gap-4 p-6">
              <div className="h-12 w-12 rounded-full bg-muted flex items-center justify-center">
                <FileText className="h-6 w-6 text-muted-foreground" />
              </div>
              <div>
                <h3 className="font-semibold">{t('quick.manageTitle')}</h3>
                <p className="text-sm text-muted-foreground">
                  {t('quick.manageDescription')}
                </p>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
