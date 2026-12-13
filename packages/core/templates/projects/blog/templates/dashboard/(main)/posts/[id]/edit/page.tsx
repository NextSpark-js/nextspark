'use client'

/**
 * Blog Theme - Edit Post Page
 *
 * Full-width WYSIWYG editor with side panel for metadata.
 * Loads existing post data and supports auto-save.
 *
 * Layout: Works within dashboard layout with fixed sub-topbar, fixed title,
 * fixed right sidebar, and scrollable content editor only.
 */

import { useState, useCallback, useEffect, useRef, use } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { useLocale, useTranslations } from 'next-intl'
import { formatLocaleDate } from '@nextsparkjs/core/lib/i18n/format'
import { ArrowLeft, Save, Eye, Loader2, Check, X, Trash2, ExternalLink } from 'lucide-react'
import { useTeamContext } from '@nextsparkjs/core/contexts/TeamContext'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { Input } from '@nextsparkjs/core/components/ui/input'
import { Label } from '@nextsparkjs/core/components/ui/label'
import { Textarea } from '@nextsparkjs/core/components/ui/textarea'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@nextsparkjs/core/components/ui/select'
import { Card, CardContent, CardHeader, CardTitle } from '@nextsparkjs/core/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  DialogClose,
} from '@nextsparkjs/core/components/ui/dialog'
import { Switch } from '@nextsparkjs/core/components/ui/switch'
import { WysiwygEditor } from '@/components/editor/WysiwygEditor'
import { FeaturedImageUpload } from '@/components/editor/FeaturedImageUpload'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { TaxonomyFields } from '@/components/editor/TaxonomyFields'
import { fetchCategories, fetchPostCategoryIds, parseTags, sameIds, savePostCategoryIds, tagsToText, type CategoryOption } from '@/lib/post-taxonomy'
import { publishedAtFor, displayStatus, toLocalInput, fromLocalInput, formatScheduled } from '@/lib/published-at'

interface PostData {
  id: string
  title: string
  slug: string
  content: string
  excerpt: string
  status: 'draft' | 'published' | 'scheduled'
  featuredImage: string
  featured: boolean
  publishedAt: string | null
  categoryIds: string[]
  tagsText: string
  createdAt: string
  updatedAt: string
}

interface PageProps {
  params: Promise<{ id: string }>
}

function buildHeaders(teamId: string | undefined): HeadersInit {
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
  }
  if (teamId) {
    headers['x-team-id'] = teamId
  }
  return headers
}

function generateSlug(title: string): string {
  return title
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
}

export default function EditPostPage({ params }: PageProps) {
  const { id } = use(params)
  const locale = useLocale()
  const t = useTranslations('blogDashboard.editor')
  const router = useRouter()
  const teamId = useTeamContext().currentTeam?.id
  const [post, setPost] = useState<PostData | null>(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [autoSaved, setAutoSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showSidebar, setShowSidebar] = useState(true)
  const [hasChanges, setHasChanges] = useState(false)
  // the team's categories to pick from, and the ones the post has in the database (null: not read, so none is written)
  const [categories, setCategories] = useState<CategoryOption[] | null | Error>(null)
  const linkedCategories = useRef<string[] | null>(null)
  // the time zone is the browser's: the page renders after the post loads, in the browser
  const timeZone = Intl.DateTimeFormat(locale).resolvedOptions().timeZone

  // Fetch post data
  useEffect(() => {
    // The team comes from the team provider, which resolves it after the first render: a request sent before it has
    // no team and the API answers 400
    if (!teamId) return

    async function fetchPost() {
      try {
        const headers = buildHeaders(teamId)
        const response = await fetch(withBasePath(`/api/v1/posts/${id}`), {
          credentials: 'include',
          headers,
        })

        if (!response.ok) {
          throw new Error(t('notFound'))
        }

        const result = await response.json()
        // the categories are a request of their own: a failure leaves them out of the save instead of emptying them
        const linked = await fetchPostCategoryIds(withBasePath, teamId, id).catch(() => null)
        linkedCategories.current = linked
        if (!linked) setError(t('categoriesLoadFailed'))
        fetchCategories(withBasePath, teamId).then(setCategories, () => setCategories(new Error('categories')))
        setPost({
          ...result.data,
          categoryIds: linked ?? [],
          tagsText: tagsToText(result.data.tags),
          content: result.data.content || '',
          excerpt: result.data.excerpt || '',
          featuredImage: result.data.featuredImage || '',
          featured: result.data.featured ?? false
        })
      } catch (err) {
        setError(err instanceof Error ? err.message : t('loadFailed'))
      } finally {
        setLoading(false)
      }
    }

    fetchPost()
  }, [id, teamId])

  // Track changes
  const updatePost = useCallback((updates: Partial<PostData>) => {
    setPost(prev => prev ? { ...prev, ...updates } : null)
    setHasChanges(true)
  }, [])

  // The slug follows the title only while it is the one the title makes (not edited by hand) and the post has never
  // been published: the address of a published post does not change when its title does
  const handleTitleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const title = e.target.value
    setPost(prev => {
      if (!prev) return prev
      // a date that has not come is not public yet (a draft with one still follows the title)
      const wasPublic = prev.status === 'published' || (!!prev.publishedAt && new Date(prev.publishedAt) <= new Date())
      const followsTitle = prev.slug === generateSlug(prev.title) && !wasPublic
      return { ...prev, title, slug: followsTitle ? generateSlug(title) : prev.slug }
    })
    setHasChanges(true)
  }, [])

  // Auto-save draft every 30 seconds
  useEffect(() => {
    if (!post || !hasChanges || post.status !== 'draft') return

    const timer = setTimeout(async () => {
      // the check only shows when the save went through
      if (await handleSave(false)) {
        setAutoSaved(true)
        setTimeout(() => setAutoSaved(false), 2000)
      }
    }, 30000)

    return () => clearTimeout(timer)
  }, [post, hasChanges])

  const save = async (showFeedback: boolean, statusOverride?: 'draft' | 'published'): Promise<boolean> => {
    if (!post) return false

    if (!post.title.trim()) {
      setError(t('titleRequired'))
      return false
    }

    setSaving(true)
    setError(null)

    // Use status override if provided (for publish/unpublish), otherwise use current post status
    const statusToSave = statusOverride ?? post.status
    // Published: the date the post has (a future one keeps it scheduled), else now. Unpublishing keeps the date (a draft is not
    // public whatever its date), so the slug stays frozen
    const publishedAtToSave = statusToSave === 'published' ? publishedAtFor(post) : post.publishedAt

    try {
      const headers = buildHeaders(teamId)
      const response = await fetch(withBasePath(`/api/v1/posts/${id}`), {
        method: 'PATCH',
        headers,
        credentials: 'include',
        body: JSON.stringify({
          title: post.title,
          slug: post.slug || generateSlug(post.title),
          content: post.content,
          excerpt: post.excerpt,
          status: statusToSave,
          featuredImage: post.featuredImage || null,
          featured: post.featured,
          tags: parseTags(post.tagsText),
          publishedAt: publishedAtToSave
        })
      })

      if (response.status === 409) throw new Error(t('slugTaken'))
      if (!response.ok) {
        const result = await response.json()
        throw new Error(result.error || t('saveFailed'))
      }

      // the entity API does not write the links to the categories: they have their own request
      if (linkedCategories.current && !sameIds(post.categoryIds, linkedCategories.current)) {
        try {
          await savePostCategoryIds(withBasePath, teamId, id, post.categoryIds)
          linkedCategories.current = post.categoryIds
        } catch (err) {
          throw new Error(t('categoriesSaveFailed', { error: err instanceof Error ? err.message : '' }))
        }
      }

      // Update local state to match what was saved
      setPost(prev => prev ? { ...prev, status: statusToSave, publishedAt: publishedAtToSave } : null)
      setHasChanges(false)

      if (showFeedback) {
        setAutoSaved(true)
        setTimeout(() => setAutoSaved(false), 2000)
      }
      return true
    } catch (err) {
      setError(err instanceof Error ? err.message : t('saveFailed'))
      return false
    } finally {
      setSaving(false)
    }
  }

  // One save at a time: the auto-save and a manual Save or Publish never send two requests together (two PATCHes could land
  // in the wrong order, two POSTs would create the post twice). A manual save waits for the one in flight; the auto-save skips.
  const inflight = useRef<Promise<boolean> | null>(null)
  const handleSave = async (showFeedback = true, statusOverride?: 'draft' | 'published') => {
    while (inflight.current) {
      if (showFeedback === false) return false
      await inflight.current
    }
    const run = save(showFeedback, statusOverride)
    inflight.current = run
    try {
      return await run
    } finally {
      inflight.current = null
    }
  }

  const handlePublish = async () => {
    if (!post) return
    await handleSave(true, 'published')
  }

  const handleUnpublish = async () => {
    if (!post) return
    await handleSave(true, 'draft')
  }

  const handleDelete = async () => {
    if (!post) return

    setDeleting(true)
    setError(null)

    try {
      const headers = buildHeaders(teamId)
      const response = await fetch(withBasePath(`/api/v1/posts/${id}`), {
        method: 'DELETE',
        headers,
        credentials: 'include',
      })

      if (!response.ok) {
        throw new Error(t('deleteFailed'))
      }

      router.push('/dashboard/posts')
    } catch (err) {
      setError(err instanceof Error ? err.message : t('deleteFailed'))
      setDeleting(false)
    }
  }

  if (loading) {
    return (
      <div className="h-[calc(100vh-7rem)] flex items-center justify-center" data-cy="post-edit-loading">
        <Loader2 className="h-8 w-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  if (!post) {
    return (
      <div className="h-[calc(100vh-7rem)] flex flex-col items-center justify-center gap-4" data-cy="post-edit-not-found">
        <p className="text-muted-foreground">{t('notFound')}</p>
        <Link href="/dashboard/posts">
          <Button variant="outline">{t('backToPosts')}</Button>
        </Link>
      </div>
    )
  }

  const scheduled = displayStatus(post) === 'scheduled'
  const goesOutLater = !!post.publishedAt && new Date(post.publishedAt) > new Date()

  return (
    <div className="relative h-[calc(100vh-7rem)] flex flex-col" data-cy="post-edit-container">
      {/* Sub-topbar */}
      <header className="shrink-0 border-b border-border bg-background" data-cy="post-edit-header">
        <div className="flex items-center justify-between h-12 px-4">
          <div className="flex items-center gap-4">
            <Link href="/dashboard/posts">
              <Button variant="ghost" size="sm" data-cy="post-edit-back">
                <ArrowLeft className="h-4 w-4 mr-2" />
                {t('back')}
              </Button>
            </Link>
            <span
              className="text-sm text-muted-foreground"
              data-cy="post-edit-status"
              data-cy-status={scheduled ? 'scheduled' : post.status}
            >
              {scheduled ? t('scheduledFor', { date: formatScheduled(post.publishedAt!, locale) }) : post.status === 'published' ? t('statusPublished') : post.status === 'scheduled' ? t('statusScheduled') : t('statusDraft')}
              {hasChanges && (
                <span data-cy="post-unsaved-indicator"> {t('unsaved')}</span>
              )}
            </span>
            {autoSaved && (
              <span className="text-xs text-green-600 flex items-center gap-1" data-cy="post-edit-autosaved">
                <Check className="h-3 w-3" />
                {t('saved')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            {post.status === 'published' && !scheduled && (
              <Link href={`/posts/${post.slug || post.id}`} target="_blank">
                <Button variant="ghost" size="sm" data-cy="post-edit-view-live">
                  <ExternalLink className="h-4 w-4 mr-2" />
                  {t('view')}
                </Button>
              </Link>
            )}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowSidebar(!showSidebar)}
              data-cy="post-edit-settings-toggle"
            >
              {showSidebar ? t('hideSettings') : t('showSettings')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleSave(true)}
              disabled={saving}
              data-cy="post-edit-save"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Save className="h-4 w-4 mr-2" />
                  {t('save')}
                </>
              )}
            </Button>
            {post.status !== 'published' ? (
              <Button size="sm" onClick={handlePublish} disabled={saving} data-cy="post-edit-publish">
                <Eye className="h-4 w-4 mr-2" />
                {goesOutLater ? t('schedule') : t('publish')}
              </Button>
            ) : (
              <Button
                variant="outline"
                size="sm"
                onClick={handleUnpublish}
                disabled={saving}
                data-cy="post-edit-unpublish"
              >
                {t('unpublish')}
              </Button>
            )}
          </div>
        </div>
      </header>

      {/* Error Banner */}
      {error && (
        <div className="shrink-0 bg-destructive/10 border-b border-destructive/20 px-4 py-2 flex items-center justify-between" data-cy="post-edit-error">
          <span className="text-sm text-destructive">{error}</span>
          <Button variant="ghost" size="sm" onClick={() => setError(null)} data-cy="post-edit-error-dismiss">
            <X className="h-4 w-4" />
          </Button>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 flex min-h-0">
        {/* Editor Column */}
        <div className="flex-1 flex flex-col min-h-0">
          {/* Fixed Title */}
          <div className="shrink-0 px-6 pt-4 pb-4 bg-background">
            <Input
              value={post.title}
              onChange={handleTitleChange}
              placeholder={t('titlePlaceholder')}
              className="text-3xl font-bold border-0 border-b rounded-none px-0 focus-visible:ring-0 focus-visible:border-primary"
              data-cy="post-edit-title"
            />
          </div>

          {/* Content Editor - fills remaining space */}
          <div className="flex-1 min-h-0 px-6 pb-6" data-cy="post-edit-content">
            <WysiwygEditor
              value={post.content}
              onChange={(content) => updatePost({ content })}
              placeholder={t('contentPlaceholder')}
              labels={{
                undo: t('toolbar.undo'), redo: t('toolbar.redo'), bold: t('toolbar.bold'), italic: t('toolbar.italic'),
                underline: t('toolbar.underline'), strikeThrough: t('toolbar.strikeThrough'), heading1: t('toolbar.heading1'),
                heading2: t('toolbar.heading2'), heading3: t('toolbar.heading3'), bulletList: t('toolbar.bulletList'),
                numberedList: t('toolbar.numberedList'), quote: t('toolbar.quote'), codeBlock: t('toolbar.codeBlock'),
                link: t('toolbar.link'), image: t('toolbar.image'), horizontalLine: t('toolbar.horizontalLine'),
                edit: t('toolbar.edit'), preview: t('toolbar.preview'), nothingToPreview: t('toolbar.nothingToPreview'),
                placeholder: t('toolbar.placeholder'), enterUrl: t('toolbar.enterUrl'), enterImageUrl: t('toolbar.enterImageUrl'),
                shortcuts: t('toolbar.shortcuts'), wordCount: (count: number) => t('toolbar.words', { count }),
              }}
              className="h-full flex flex-col"
            />
          </div>
        </div>

        {/* Right Sidebar */}
        {showSidebar && (
          <div className="w-72 border-l border-border bg-background overflow-y-auto shrink-0" data-cy="post-edit-settings">
            <div className="p-4 space-y-4">
              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm">{t('settingsTitle')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  {/* Status */}
                  <div className="space-y-2">
                    <Label>{t('status')}</Label>
                    <Select
                      value={post.status}
                      onValueChange={(value: 'draft' | 'published') =>
                        updatePost({ status: value })
                      }
                    >
                      <SelectTrigger data-cy="post-edit-status-select">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="draft">{t('statusDraft')}</SelectItem>
                        <SelectItem value="published">{t('statusPublished')}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  {/* Publish date: empty = now; a date that has not come keeps a published post hidden until then */}
                  <div className="space-y-2">
                    <Label htmlFor="post-edit-published-at">{t('publishDate')}</Label>
                    <Input
                      id="post-edit-published-at"
                      type="datetime-local"
                      value={toLocalInput(post.publishedAt)}
                      onChange={(e) => updatePost({ publishedAt: fromLocalInput(e.target.value) })}
                      data-cy="post-edit-published-at"
                    />
                    <p className="text-xs text-muted-foreground">
                      {t('publishDateHint')} {t('timeZone', { timeZone })}
                    </p>
                  </div>

                  {/* Slug */}
                  <div className="space-y-2">
                    <Label>{t('slug')}</Label>
                    <Input
                      value={post.slug}
                      onChange={(e) => updatePost({ slug: e.target.value })}
                      placeholder={t('slugPlaceholder')}
                      data-cy="post-edit-slug"
                    />
                  </div>

                  {/* Excerpt */}
                  <div className="space-y-2">
                    <Label>{t('excerpt')}</Label>
                    <Textarea
                      value={post.excerpt}
                      onChange={(e) => updatePost({ excerpt: e.target.value })}
                      placeholder={t('excerptPlaceholder')}
                      rows={3}
                      data-cy="post-edit-excerpt"
                    />
                  </div>

                  <TaxonomyFields
                    prefix="post-edit"
                    categories={categories}
                    selected={post.categoryIds}
                    onSelect={(categoryIds) => updatePost({ categoryIds })}
                    tags={post.tagsText}
                    onTags={(tagsText) => updatePost({ tagsText })}
                    labels={{
                      categories: t('categories'), noCategories: t('noCategories'), createCategories: t('createCategories'),
                      categoriesFailed: t('categoriesFailed'), tags: t('tags'), tagsPlaceholder: t('tagsPlaceholder'), tagsHint: t('tagsHint'),
                    }}
                  />

                  {/* Featured Image */}
                  <div className="space-y-2" data-cy="post-edit-featured-image">
                    <Label>{t('featuredImage')}</Label>
                    <FeaturedImageUpload
                      value={post.featuredImage}
                      onChange={(url) => updatePost({ featuredImage: url })}
                      labels={{
                        clickToUpload: t('image.clickToUpload'), orDragAndDrop: t('image.orDragAndDrop'), formats: t('image.formats'),
                        preview: t('image.preview'), notAnImage: t('image.notAnImage'), tooBig: t('image.tooBig'), failed: t('image.failed'),
                      }}
                    />
                  </div>

                  {/* Featured Toggle */}
                  <div className="flex items-center justify-between">
                    <div className="space-y-0.5">
                      <Label htmlFor="featured">{t('featuredPost')}</Label>
                      <p className="text-xs text-muted-foreground">
                        {t('featuredPostHint')}
                      </p>
                    </div>
                    <Switch
                      id="featured"
                      checked={post.featured}
                      onCheckedChange={(checked: boolean) => updatePost({ featured: checked })}
                      data-cy="post-edit-featured-toggle"
                    />
                  </div>
                </CardContent>
              </Card>

              {/* Danger Zone */}
              <Card className="border-destructive/50">
                <CardHeader className="py-3">
                  <CardTitle className="text-sm text-destructive">{t('dangerZone')}</CardTitle>
                </CardHeader>
                <CardContent>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button
                        variant="outline"
                        size="sm"
                        className="w-full text-destructive border-destructive/50 hover:bg-destructive/10"
                        disabled={deleting}
                        data-cy="post-edit-delete"
                      >
                        {deleting ? (
                          <Loader2 className="h-4 w-4 animate-spin mr-2" />
                        ) : (
                          <Trash2 className="h-4 w-4 mr-2" />
                        )}
                        {t('deletePost')}
                      </Button>
                    </DialogTrigger>
                    <DialogContent data-cy="post-edit-delete-dialog">
                      <DialogHeader>
                        <DialogTitle>{t('deletePost')}</DialogTitle>
                        <DialogDescription>
                          {t('deleteConfirm', { title: post.title })}
                        </DialogDescription>
                      </DialogHeader>
                      <DialogFooter>
                        <DialogClose asChild>
                          <Button variant="outline" data-cy="post-edit-delete-cancel">{t('cancel')}</Button>
                        </DialogClose>
                        <Button
                          variant="destructive"
                          onClick={handleDelete}
                          data-cy="post-edit-delete-confirm"
                        >
                          {t('delete')}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </CardContent>
              </Card>

              {/* Meta Info */}
              <div className="text-xs text-muted-foreground space-y-1 pt-4">
                <p>{t('created', { date: formatLocaleDate(post.createdAt, locale) })}</p>
                <p>{t('updated', { date: formatLocaleDate(post.updatedAt, locale) })}</p>
                {post.publishedAt && (
                  <p>{t(scheduled ? 'scheduledOn' : 'publishedOn', { date: formatLocaleDate(post.publishedAt, locale) })}</p>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
