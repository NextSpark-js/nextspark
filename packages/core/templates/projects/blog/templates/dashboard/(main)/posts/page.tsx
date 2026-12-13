'use client'

/**
 * Blog Theme - Custom Posts List Page
 *
 * Modern, responsive posts management with:
 * - Grid/Table view toggle
 * - Status filters
 * - Bulk actions on the selected posts (publish, unpublish, delete), one request per post, with the result of each
 * - Inline actions (edit, view, publish, unpublish, delete)
 *
 * What a user sees follows `posts.publish` and `posts.delete`: the API refuses the rest. The texts are in
 * `messages/<locale>.json` under `blogDashboard.posts`.
 */

import { useLocale, useTranslations } from 'next-intl'
import { useState, useEffect, useCallback } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { displayStatus, formatScheduled, publishedAtFor } from '@/lib/published-at'
import { useTeamContext } from '@nextsparkjs/core/contexts/TeamContext'
import { usePermissions } from '@nextsparkjs/core/lib/permissions/hooks'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { Input } from '@nextsparkjs/core/components/ui/input'
import { Badge } from '@nextsparkjs/core/components/ui/badge'
import { Checkbox } from '@nextsparkjs/core/components/ui/checkbox'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@nextsparkjs/core/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@nextsparkjs/core/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@nextsparkjs/core/components/ui/select'
import { Card, CardContent } from '@nextsparkjs/core/components/ui/card'
import { cn } from '@nextsparkjs/core/lib/utils'
import {
  Plus,
  Search,
  MoreHorizontal,
  Pencil,
  Eye,
  Trash2,
  CheckCircle,
  Clock,
  Calendar,
  FileText,
  LayoutGrid,
  LayoutList,
  Filter,
  ArrowUpDown,
  Loader2,
  ExternalLink,
  Archive,
  Send,
  ImageIcon,
} from 'lucide-react'
import { withBasePath, withBasePathIfInApp } from '@nextsparkjs/core/lib/base-path'
import { postsFor, runPostAction, type PostAction } from '@/lib/post-actions'

interface Post {
  id: string
  title: string
  slug: string
  excerpt: string | null
  content: string | null
  featuredImage: string | null
  status: 'draft' | 'published' | 'scheduled'
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

type ViewMode = 'table' | 'grid'
type StatusFilter = 'all' | 'published' | 'draft' | 'scheduled'
type SortOption = 'updatedAt' | 'createdAt' | 'title' | 'publishedAt'

function getActiveTeamId(): string | null {
  if (typeof window === 'undefined') return null
  return localStorage.getItem('activeTeamId')
}

// The team of the team provider; localStorage only while the provider has not resolved it
function buildHeaders(teamId?: string): HeadersInit {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  }
  const team = teamId ?? getActiveTeamId()
  if (team) {
    headers['x-team-id'] = team
  }
  return headers
}

function formatDate(dateString: string | null | undefined, locale: string): string {
  if (!dateString) return '-'
  const date = new Date(dateString)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const absolute = () =>
    date.toLocaleDateString(locale, {
      month: 'short',
      day: 'numeric',
      year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined,
    })
  // a date that has not come (a scheduled post) shows as a date, not as a negative age
  if (diffMs < 0) return absolute()

  const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24))
  if (diffDays >= 7) return absolute()

  const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (diffDays >= 1) return relative.format(-diffDays, 'day')
  const diffHours = Math.floor(diffMs / (1000 * 60 * 60))
  if (diffHours >= 1) return relative.format(-diffHours, 'hour')
  const diffMins = Math.floor(diffMs / (1000 * 60))
  return diffMins <= 1 ? relative.format(0, 'second') : relative.format(-diffMins, 'minute')
}

function getStatusColor(status: string): string {
  switch (status) {
    case 'published':
      return 'bg-green-500/15 text-green-700 border border-green-500/20 dark:bg-green-500/20 dark:text-green-400 dark:border-green-500/30'
    case 'draft':
      return 'bg-amber-500/15 text-amber-700 border border-amber-500/20 dark:bg-amber-500/20 dark:text-amber-400 dark:border-amber-500/30'
    case 'scheduled':
      return 'bg-blue-500/15 text-blue-700 border border-blue-500/20 dark:bg-blue-500/20 dark:text-blue-400 dark:border-blue-500/30'
    default:
      return 'bg-gray-500/15 text-gray-700 border border-gray-500/20 dark:bg-gray-500/20 dark:text-gray-400 dark:border-gray-500/30'
  }
}

function getStatusIcon(status: string) {
  switch (status) {
    case 'published':
      return <CheckCircle className="h-3 w-3" />
    case 'draft':
      return <Clock className="h-3 w-3" />
    case 'scheduled':
      return <Calendar className="h-3 w-3" />
    default:
      return <FileText className="h-3 w-3" />
  }
}

// A constant, so the permission hook does not read a new object on every render
const POST_PERMISSIONS = { canPublish: 'posts.publish', canDelete: 'posts.delete' } as const

interface Notice {
  kind: 'success' | 'error'
  text: string
}

export default function PostsListPage() {
  const locale = useLocale()
  const t = useTranslations('posts.dashboard.posts')
  const router = useRouter()
  const teamId = useTeamContext().currentTeam?.id
  const { canPublish, canDelete } = usePermissions(POST_PERMISSIONS)
  const bulkEnabled = canPublish || canDelete
  const [posts, setPosts] = useState<Post[]>([])
  const [loading, setLoading] = useState(true)
  const [searchQuery, setSearchQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all')
  const [sortBy, setSortBy] = useState<SortOption>('updatedAt')
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc')
  const [viewMode, setViewMode] = useState<ViewMode>('table')
  const [selectedPosts, setSelectedPosts] = useState<Set<string>>(new Set())
  const [deleteTargets, setDeleteTargets] = useState<Post[]>([])
  const [actionLoading, setActionLoading] = useState<string | null>(null)
  const [bulkRunning, setBulkRunning] = useState(false)
  const [notice, setNotice] = useState<Notice | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)

  // Fetch posts. `silent` refreshes the list after an action without swapping it for the spinner.
  const fetchPosts = useCallback(async (silent = false) => {
    // The team comes from the team provider, which resolves it after the first render: a request sent before it has
    // no team and the API answers 400
    if (!teamId) return
    try {
      if (!silent) setLoading(true)
      const headers = buildHeaders(teamId)
      const params = new URLSearchParams({
        limit: '100',
        sortBy,
        sortOrder,
      })

      const response = await fetch(withBasePath(`/api/v1/posts?${params}`), {
        credentials: 'include',
        headers,
      })

      if (!response.ok) throw new Error('Failed to fetch posts')

      const result = await response.json()
      const fetched: Post[] = result.data || []
      setPosts(fetched)
      setLoadFailed(false)
      // what was selected and is gone (deleted elsewhere) is not selected any more
      setSelectedPosts(prev => {
        const ids = new Set(fetched.map(post => post.id))
        const kept = [...prev].filter(id => ids.has(id))
        return kept.length === prev.size ? prev : new Set(kept)
      })
    } catch (error) {
      console.error('Error fetching posts:', error)
      setLoadFailed(true)
    } finally {
      setLoading(false)
    }
  }, [sortBy, sortOrder, teamId])

  useEffect(() => {
    fetchPosts()
  }, [fetchPosts])

  // Filter and search posts
  const filteredPosts = posts.filter((post) => {
    // Status filter
    if (statusFilter !== 'all' && displayStatus(post) !== statusFilter) {
      return false
    }

    // Search query
    if (searchQuery) {
      const query = searchQuery.toLowerCase()
      return (
        post.title.toLowerCase().includes(query) ||
        post.excerpt?.toLowerCase().includes(query) ||
        post.slug.toLowerCase().includes(query)
      )
    }

    return true
  })

  // Post stats
  const stats = {
    total: posts.length,
    published: posts.filter((p) => displayStatus(p) === 'published').length,
    draft: posts.filter((p) => displayStatus(p) === 'draft').length,
    scheduled: posts.filter((p) => displayStatus(p) === 'scheduled').length,
  }

  // a published post whose date has not come is shown as scheduled, with the date (the row's own status stays what the API says)
  const statusLabel = (post: Post) => {
    const status = displayStatus(post)
    if (status === 'scheduled' && post.publishedAt) return t('scheduledFor', { date: formatScheduled(post.publishedAt, locale) })
    return ['published', 'draft', 'scheduled'].includes(status) ? t(`status.${status}` as 'status.draft') : status
  }

  // Selection handlers
  // A bulk action acts on what the user can see: a selected post a filter or the search hides is left alone
  const selected = filteredPosts.filter((post) => selectedPosts.has(post.id))

  const toggleSelectAll = () => {
    if (selected.length === filteredPosts.length) {
      setSelectedPosts(new Set())
    } else {
      setSelectedPosts(new Set(filteredPosts.map((p) => p.id)))
    }
  }

  const toggleSelectPost = (postId: string) => {
    const newSelected = new Set(selectedPosts)
    if (newSelected.has(postId)) {
      newSelected.delete(postId)
    } else {
      newSelected.add(postId)
    }
    setSelectedPosts(newSelected)
  }

  /**
   * Runs an action on posts (one, or a selection) and says what happened: how many were accepted and, for the rest,
   * what the API answered. What failed stays selected, so the action can be tried again; the list is read again after.
   */
  const runAction = async (action: PostAction, targets: Post[]) => {
    const affected = postsFor(action, targets)
    if (affected.length === 0) return false
    const outcome = await runPostAction(action, affected, (post, request) =>
      fetch(withBasePath(`/api/v1/posts/${post.id}`), { ...request, headers: buildHeaders(teamId), credentials: 'include' }),
    )
    const failedIds = new Set(outcome.failed.map((failure) => failure.id))
    // the posts this action ran on leave the selection, but the ones that failed stay; the rest of the selection is kept
    const ran = new Set(targets.map((post) => post.id))
    setSelectedPosts((prev) => new Set([...prev].filter((id) => !ran.has(id) || failedIds.has(id))))
    // a post published with a date that has not come is scheduled, not live
    const scheduled = action === 'publish' ? affected.filter((post) => outcome.done.includes(post.id) && displayStatus({ status: 'published', publishedAt: publishedAtFor(post) }) === 'scheduled').length : 0
    const doneText = [
      outcome.done.length - scheduled > 0 || scheduled === 0 ? t(`notice.${action}`, { count: outcome.done.length - scheduled }) : '',
      scheduled > 0 ? t('notice.scheduled', { count: scheduled }) : '',
    ].filter(Boolean).join(', ')
    if (outcome.failed.length > 0) {
      const errors = [...new Set(outcome.failed.map((failure) => failure.error))].join('; ')
      setNotice({ kind: 'error', text: `${outcome.done.length > 0 ? `${doneText}. ` : ''}${t('notice.failed', { count: outcome.failed.length, errors })}` })
    } else {
      setNotice({ kind: 'success', text: doneText })
    }
    await fetchPosts(true)
    return outcome.failed.length === 0
  }

  // Action handlers
  const handlePublish = async (post: Post) => {
    setActionLoading(post.id)
    try {
      await runAction('publish', [post])
    } finally {
      setActionLoading(null)
    }
  }

  const handleUnpublish = async (post: Post) => {
    setActionLoading(post.id)
    try {
      await runAction('unpublish', [post])
    } finally {
      setActionLoading(null)
    }
  }

  const openDeleteDialog = (targets: Post[]) => setDeleteTargets(targets)

  const handleDelete = async () => {
    const targets = deleteTargets
    if (targets.length === 0) return
    setBulkRunning(true)
    try {
      await runAction('delete', targets)
    } finally {
      setBulkRunning(false)
      setDeleteTargets([])
    }
  }

  // Bulk actions
  const handleBulk = async (action: Exclude<PostAction, 'delete'>) => {
    setBulkRunning(true)
    try {
      await runAction(action, selected)
    } finally {
      setBulkRunning(false)
    }
  }

  return (
    <div className="py-6 px-4 sm:px-6 lg:px-8" data-cy="posts-list-container">
      <div className="max-w-7xl mx-auto space-y-6">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold" data-cy="posts-list-title">{t('title')}</h1>
            <p className="text-sm text-muted-foreground mt-1">
              {t('subtitle')}
            </p>
          </div>
          <Link href="/dashboard/posts/create">
            <Button data-cy="posts-create-button">
              <Plus className="h-4 w-4 mr-2" />
              {t('newPost')}
            </Button>
          </Link>
        </div>

        {/* The list could not be read */}
        {loadFailed && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive" data-cy="posts-load-error">
            {t('loadError')}
          </div>
        )}

        {/* Result of the last action */}
        {notice && (
          <div
            role={notice.kind === 'error' ? 'alert' : 'status'}
            className={cn(
              'flex items-start justify-between gap-4 rounded-lg border px-4 py-3 text-sm',
              notice.kind === 'error'
                ? 'border-destructive/30 bg-destructive/10 text-destructive'
                : 'border-green-500/30 bg-green-500/10 text-green-700 dark:text-green-400'
            )}
            data-cy="posts-notice"
            data-cy-kind={notice.kind}
          >
            <span>{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="shrink-0 underline" data-cy="posts-notice-dismiss">
              {t('notice.dismiss')}
            </button>
          </div>
        )}

        {/* Stats Cards */}
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          <button
            onClick={() => setStatusFilter('all')}
            data-cy="posts-stat-all"
            className={cn(
              'p-4 rounded-lg border text-left transition-colors',
              statusFilter === 'all'
                ? 'border-primary bg-primary/5'
                : 'border-border hover:bg-muted/50'
            )}
          >
            <div className="text-2xl font-bold">{stats.total}</div>
            <div className="text-sm text-muted-foreground">{t('stats.all')}</div>
          </button>
          <button
            onClick={() => setStatusFilter('published')}
            data-cy="posts-stat-published"
            className={cn(
              'p-4 rounded-lg border text-left transition-colors',
              statusFilter === 'published'
                ? 'border-green-500 bg-green-50 dark:bg-green-900/20'
                : 'border-border hover:bg-muted/50'
            )}
          >
            <div className="text-2xl font-bold text-green-600">{stats.published}</div>
            <div className="text-sm text-muted-foreground">{t('stats.published')}</div>
          </button>
          <button
            onClick={() => setStatusFilter('draft')}
            data-cy="posts-stat-draft"
            className={cn(
              'p-4 rounded-lg border text-left transition-colors',
              statusFilter === 'draft'
                ? 'border-amber-500 bg-amber-50 dark:bg-amber-900/20'
                : 'border-border hover:bg-muted/50'
            )}
          >
            <div className="text-2xl font-bold text-amber-600">{stats.draft}</div>
            <div className="text-sm text-muted-foreground">{t('stats.draft')}</div>
          </button>
          <button
            onClick={() => setStatusFilter('scheduled')}
            data-cy="posts-stat-scheduled"
            className={cn(
              'p-4 rounded-lg border text-left transition-colors',
              statusFilter === 'scheduled'
                ? 'border-blue-500 bg-blue-50 dark:bg-blue-900/20'
                : 'border-border hover:bg-muted/50'
            )}
          >
            <div className="text-2xl font-bold text-blue-600">{stats.scheduled}</div>
            <div className="text-sm text-muted-foreground">{t('stats.scheduled')}</div>
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center justify-between" data-cy="posts-toolbar">
          <div className="flex flex-1 gap-2 w-full sm:w-auto">
            {/* Search */}
            <div className="relative flex-1 sm:max-w-xs">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder={t('searchPlaceholder')}
                aria-label={t('searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-9"
                data-cy="posts-search-input"
              />
            </div>

            {/* Sort */}
            <Select value={sortBy} onValueChange={(v: string) => setSortBy(v as SortOption)}>
              <SelectTrigger className="w-[140px]" data-cy="posts-sort-select">
                <ArrowUpDown className="h-4 w-4 mr-2" />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="updatedAt">{t('sort.updatedAt')}</SelectItem>
                <SelectItem value="createdAt">{t('sort.createdAt')}</SelectItem>
                <SelectItem value="publishedAt">{t('sort.publishedAt')}</SelectItem>
                <SelectItem value="title">{t('sort.title')}</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex gap-2">
            {/* Bulk Actions: what the user may do to the selected posts */}
            {bulkEnabled && selected.length > 0 && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="outline" size="sm" disabled={bulkRunning} data-cy="posts-bulk-actions">
                    {bulkRunning && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
                    {t('bulk.selected', { count: selected.length })}
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {canPublish && (
                    <DropdownMenuItem onClick={() => handleBulk('publish')} data-cy="posts-bulk-publish">
                      <Send className="h-4 w-4 mr-2" />
                      {t('bulk.publish')}
                    </DropdownMenuItem>
                  )}
                  {canPublish && (
                    <DropdownMenuItem onClick={() => handleBulk('unpublish')} data-cy="posts-bulk-unpublish">
                      <Archive className="h-4 w-4 mr-2" />
                      {t('bulk.unpublish')}
                    </DropdownMenuItem>
                  )}
                  {canPublish && canDelete && <DropdownMenuSeparator />}
                  {canDelete && (
                    <DropdownMenuItem onClick={() => openDeleteDialog(selected)} className="text-destructive" data-cy="posts-bulk-delete">
                      <Trash2 className="h-4 w-4 mr-2" />
                      {t('bulk.delete')}
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => setSelectedPosts(new Set())} data-cy="posts-bulk-clear">
                    {t('bulk.clear')}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}

            {/* View Toggle */}
            <div className="flex border rounded-lg overflow-hidden">
              <button
                onClick={() => setViewMode('table')}
                aria-label={t('view.table')}
                data-cy="posts-view-table"
                className={cn(
                  'p-2 transition-colors',
                  viewMode === 'table'
                    ? 'bg-primary text-primary-foreground'
                    : 'hover:bg-muted'
                )}
              >
                <LayoutList className="h-4 w-4" />
              </button>
              <button
                onClick={() => setViewMode('grid')}
                aria-label={t('view.grid')}
                data-cy="posts-view-grid"
                className={cn(
                  'p-2 transition-colors',
                  viewMode === 'grid'
                    ? 'bg-primary text-primary-foreground'
                    : 'hover:bg-muted'
                )}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Content */}
        {loading ? (
          <div className="flex items-center justify-center py-12" data-cy="posts-loading">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
          </div>
        ) : filteredPosts.length === 0 ? (
          <Card data-cy="posts-empty">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <FileText className="h-12 w-12 text-muted-foreground/50 mb-4" />
              <h3 className="font-medium text-lg mb-2">{t('empty.title')}</h3>
              <p className="text-sm text-muted-foreground mb-4">
                {searchQuery || statusFilter !== 'all' ? t('empty.filtered') : t('empty.start')}
              </p>
              {!searchQuery && statusFilter === 'all' && (
                <Link href="/dashboard/posts/create">
                  <Button data-cy="posts-empty-create">
                    <Plus className="h-4 w-4 mr-2" />
                    {t('empty.create')}
                  </Button>
                </Link>
              )}
            </CardContent>
          </Card>
        ) : viewMode === 'table' ? (
          /* Table View */
          <div className="border rounded-lg overflow-hidden" data-cy="posts-table-container">
            <div className="overflow-x-auto">
              <table className="w-full" data-cy="posts-table">
                <thead className="bg-muted/50">
                  <tr className="border-b">
                    <th className="p-3 text-left w-10">
                      {bulkEnabled && (
                        <Checkbox
                          checked={selected.length === filteredPosts.length && filteredPosts.length > 0}
                          onCheckedChange={toggleSelectAll}
                          aria-label={t('bulk.selectAll')}
                          data-cy="posts-select-all"
                        />
                      )}
                    </th>
                    <th className="p-3 text-left text-sm font-medium text-muted-foreground">
                      {t('columns.post')}
                    </th>
                    <th className="p-3 text-left text-sm font-medium text-muted-foreground hidden md:table-cell">
                      {t('columns.status')}
                    </th>
                    <th className="p-3 text-left text-sm font-medium text-muted-foreground hidden lg:table-cell">
                      {t('columns.published')}
                    </th>
                    <th className="p-3 text-left text-sm font-medium text-muted-foreground hidden sm:table-cell">
                      {t('columns.updated')}
                    </th>
                    <th className="p-3 text-right text-sm font-medium text-muted-foreground w-10">
                      <span className="sr-only">{t('columns.actions')}</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {filteredPosts.map((post) => (
                    <tr
                      key={post.id}
                      className="hover:bg-muted/30 transition-colors group"
                      data-cy={`posts-row-${post.id}`}
                    >
                      <td className="p-3">
                        {bulkEnabled && (
                          <Checkbox
                            checked={selectedPosts.has(post.id)}
                            onCheckedChange={() => toggleSelectPost(post.id)}
                            aria-label={t('bulk.selectPost')}
                            data-cy={`posts-select-${post.id}`}
                          />
                        )}
                      </td>
                      <td className="p-3">
                        <div className="flex items-center gap-3">
                          {/* Thumbnail */}
                          <div className="hidden sm:block flex-shrink-0 w-16 h-12 rounded overflow-hidden bg-muted">
                            {post.featuredImage ? (
                              <Image
                                src={withBasePathIfInApp(post.featuredImage)}
                                alt=""
                                width={64}
                                height={48}
                                className="w-full h-full object-cover"
                              />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center">
                                <ImageIcon className="h-5 w-5 text-muted-foreground/50" />
                              </div>
                            )}
                          </div>
                          <div className="min-w-0">
                            <Link
                              href={`/dashboard/posts/${post.id}/edit`}
                              className="font-medium hover:text-primary transition-colors line-clamp-1"
                              data-cy={`posts-title-${post.id}`}
                            >
                              {post.title || t('untitled')}
                            </Link>
                            {post.excerpt && (
                              <p className="text-sm text-muted-foreground line-clamp-1 mt-0.5">
                                {post.excerpt}
                              </p>
                            )}
                            {/* Mobile Status Badge */}
                            <div className="mt-1 md:hidden">
                              <span
                                className={cn(
                                  'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium',
                                  getStatusColor(displayStatus(post))
                                )}
                              >
                                {getStatusIcon(displayStatus(post))}
                                {statusLabel(post)}
                              </span>
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3 hidden md:table-cell">
                        <span
                          className={cn(
                            'inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium',
                            getStatusColor(displayStatus(post))
                          )}
                          data-cy={`posts-status-${post.id}`}
                          data-cy-status={displayStatus(post)}
                        >
                          {getStatusIcon(displayStatus(post))}
                          {statusLabel(post)}
                        </span>
                      </td>
                      <td className="p-3 text-sm text-muted-foreground hidden lg:table-cell">
                        {formatDate(post.publishedAt, locale)}
                      </td>
                      <td className="p-3 text-sm text-muted-foreground hidden sm:table-cell">
                        {formatDate(post.updatedAt, locale)}
                      </td>
                      <td className="p-3 text-right">
                        <DropdownMenu>
                          <DropdownMenuTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity"
                              disabled={actionLoading === post.id}
                              data-cy={`posts-actions-${post.id}`}
                            >
                              {actionLoading === post.id ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                              ) : (
                                <MoreHorizontal className="h-4 w-4" />
                              )}
                            </Button>
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="w-48">
                            <DropdownMenuItem
                              onClick={() => router.push(`/dashboard/posts/${post.id}/edit`)}
                              data-cy={`posts-edit-${post.id}`}
                            >
                              <Pencil className="h-4 w-4 mr-2" />
                              {t('edit')}
                            </DropdownMenuItem>
                            {displayStatus(post) === 'published' && (
                              <DropdownMenuItem asChild data-cy={`posts-view-live-${post.id}`}>
                                <Link href={`/posts/${post.slug || post.id}`} target="_blank">
                                  <ExternalLink className="h-4 w-4 mr-2" />
                                  {t('viewLive')}
                                </Link>
                              </DropdownMenuItem>
                            )}
                            {canPublish && <DropdownMenuSeparator />}
                            {canPublish && (post.status === 'published' ? (
                              <DropdownMenuItem onClick={() => handleUnpublish(post)} data-cy={`posts-unpublish-${post.id}`}>
                                <Archive className="h-4 w-4 mr-2" />
                                {t('unpublish')}
                              </DropdownMenuItem>
                            ) : (
                              <DropdownMenuItem onClick={() => handlePublish(post)} data-cy={`posts-publish-${post.id}`}>
                                <Send className="h-4 w-4 mr-2" />
                                {t('publish')}
                              </DropdownMenuItem>
                            ))}
                            {canDelete && <DropdownMenuSeparator />}
                            {canDelete && (
                              <DropdownMenuItem
                                onClick={() => openDeleteDialog([post])}
                                className="text-destructive focus:text-destructive"
                                data-cy={`posts-delete-${post.id}`}
                              >
                                <Trash2 className="h-4 w-4 mr-2" />
                                {t('delete')}
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          /* Grid View */
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4" data-cy="posts-grid-container">
            {filteredPosts.map((post) => (
              <Card
                key={post.id}
                className="group overflow-hidden hover:shadow-md transition-shadow"
                data-cy={`posts-card-${post.id}`}
              >
                {/* Featured Image */}
                <div className="aspect-video relative bg-muted">
                  {post.featuredImage ? (
                    <Image
                      src={withBasePathIfInApp(post.featuredImage)}
                      alt=""
                      fill
                      className="object-cover"
                    />
                  ) : (
                    <div className="absolute inset-0 flex items-center justify-center">
                      <ImageIcon className="h-10 w-10 text-muted-foreground/30" />
                    </div>
                  )}
                  {/* Status Badge */}
                  <div className="absolute top-2 left-2">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium shadow-sm',
                        getStatusColor(displayStatus(post))
                      )}
                    >
                      {getStatusIcon(displayStatus(post))}
                      {statusLabel(post)}
                    </span>
                  </div>
                  {/* Selection Checkbox */}
                  <div className="absolute top-2 right-2">
                    {bulkEnabled && (
                      <Checkbox
                        checked={selectedPosts.has(post.id)}
                        onCheckedChange={() => toggleSelectPost(post.id)}
                        aria-label={t('bulk.selectPost')}
                        data-cy={`posts-select-${post.id}`}
                        className="bg-background/80 backdrop-blur-sm"
                      />
                    )}
                  </div>
                </div>

                <CardContent className="p-4">
                  <Link
                    href={`/dashboard/posts/${post.id}/edit`}
                    className="font-medium hover:text-primary transition-colors line-clamp-2"
                    data-cy={`posts-card-title-${post.id}`}
                  >
                    {post.title || t('untitled')}
                  </Link>
                  {post.excerpt && (
                    <p className="text-sm text-muted-foreground line-clamp-2 mt-1">
                      {post.excerpt}
                    </p>
                  )}

                  <div className="flex items-center justify-between mt-4 pt-4 border-t">
                    <span className="text-xs text-muted-foreground">
                      {formatDate(post.updatedAt, locale)}
                    </span>
                    <div className="flex gap-1">
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => router.push(`/dashboard/posts/${post.id}/edit`)}
                        aria-label={t('edit')}
                      >
                        <Pencil className="h-4 w-4" />
                      </Button>
                      {displayStatus(post) === 'published' && (
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={t('viewLive')} asChild>
                          <Link href={`/posts/${post.slug || post.id}`} target="_blank">
                            <ExternalLink className="h-4 w-4" />
                          </Link>
                        </Button>
                      )}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon" className="h-8 w-8" aria-label={t('columns.actions')} disabled={actionLoading === post.id}>
                            <MoreHorizontal className="h-4 w-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          {canPublish && (post.status === 'published' ? (
                            <DropdownMenuItem onClick={() => handleUnpublish(post)}>
                              <Archive className="h-4 w-4 mr-2" />
                              {t('unpublish')}
                            </DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onClick={() => handlePublish(post)}>
                              <Send className="h-4 w-4 mr-2" />
                              {t('publish')}
                            </DropdownMenuItem>
                          ))}
                          {canPublish && canDelete && <DropdownMenuSeparator />}
                          {canDelete && (
                            <DropdownMenuItem
                              onClick={() => openDeleteDialog([post])}
                              className="text-destructive"
                            >
                              <Trash2 className="h-4 w-4 mr-2" />
                              {t('delete')}
                            </DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Results count */}
        {!loading && filteredPosts.length > 0 && (
          <div className="text-sm text-muted-foreground text-center">
            {t('showing', { shown: filteredPosts.length, total: posts.length })}
          </div>
        )}
      </div>

      {/* Delete Confirmation Dialog: one post, or the selection */}
      <Dialog open={deleteTargets.length > 0} onOpenChange={(open) => !open && !bulkRunning && setDeleteTargets([])}>
        <DialogContent data-cy="posts-delete-dialog">
          <DialogHeader>
            <DialogTitle>
              {deleteTargets.length > 1 ? t('deleteDialog.titleMany', { count: deleteTargets.length }) : t('deleteDialog.title')}
            </DialogTitle>
            <DialogDescription>
              {deleteTargets.length > 1
                ? t('deleteDialog.descriptionMany', { count: deleteTargets.length })
                : t('deleteDialog.description', { title: deleteTargets[0]?.title ?? '' })}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setDeleteTargets([])} disabled={bulkRunning} data-cy="posts-delete-cancel">
              {t('deleteDialog.cancel')}
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={bulkRunning}
              data-cy="posts-delete-confirm"
            >
              {bulkRunning ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              {t('deleteDialog.confirm')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
