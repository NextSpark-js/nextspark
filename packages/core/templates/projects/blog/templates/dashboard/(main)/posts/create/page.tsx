'use client'

/**
 * Blog Theme - Create Post Page
 *
 * Full-width WYSIWYG editor with side panel for metadata.
 * Designed for distraction-free writing.
 *
 * Layout: Works within dashboard layout with fixed sub-topbar, fixed title,
 * fixed right sidebar, and scrollable content editor only.
 */

import { useState, useCallback, useEffect, useRef } from 'react'
import { useRouter } from 'next/navigation'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { ArrowLeft, Save, Eye, Loader2, Check, X } from 'lucide-react'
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
import { Switch } from '@nextsparkjs/core/components/ui/switch'
import { WysiwygEditor } from '@/components/editor/WysiwygEditor'
import { FeaturedImageUpload } from '@/components/editor/FeaturedImageUpload'
import { withBasePath } from '@nextsparkjs/core/lib/base-path'
import { TaxonomyFields } from '@/components/editor/TaxonomyFields'
import { fetchCategories, parseTags, sameIds, savePostCategoryIds, type CategoryOption } from '@/lib/post-taxonomy'
import { publishedAtFor, displayStatus, toLocalInput, fromLocalInput, formatScheduled } from '@/lib/published-at'

interface PostData {
  title: string
  slug: string
  content: string
  excerpt: string
  status: 'draft' | 'published'
  featuredImage: string
  featured: boolean
  publishedAt: string | null
  categoryIds: string[]
  tagsText: string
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

export default function CreatePostPage() {
  const router = useRouter()
  const locale = useLocale()
  const t = useTranslations('blogDashboard.editor')
  const teamId = useTeamContext().currentTeam?.id
  const [post, setPost] = useState<PostData>({
    title: '',
    slug: '',
    content: '',
    excerpt: '',
    status: 'draft',
    featuredImage: '',
    featured: false,
    publishedAt: null,
    categoryIds: [],
    tagsText: ''
  })
  const [saving, setSaving] = useState(false)
  const [autoSaved, setAutoSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [showSidebar, setShowSidebar] = useState(true)
  // the time zone is the browser's: known only after the first render, so the server and the client render the same
  const [timeZone, setTimeZone] = useState('')
  useEffect(() => setTimeZone(Intl.DateTimeFormat(locale).resolvedOptions().timeZone), [])
  // The id of the post once the first save created it: every later save (the auto-save, then Save Draft or Publish)
  // updates that post instead of creating another one with the same slug
  const savedId = useRef<string | null>(null)
  // the team's categories to pick from, and the ones the last save linked to the post
  const [categories, setCategories] = useState<CategoryOption[] | null | Error>(null)
  const linkedCategories = useRef<string[]>([])
  useEffect(() => {
    if (!teamId) return
    fetchCategories(withBasePath, teamId).then(setCategories, () => setCategories(new Error('categories')))
  }, [teamId])

  // The slug follows the title until it is edited by hand
  const handleTitleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const title = e.target.value
    setPost(prev => ({
      ...prev,
      title,
      slug: prev.slug === generateSlug(prev.title) ? generateSlug(title) : prev.slug
    }))
  }, [])

  // Auto-save the draft 30 seconds after the last change
  useEffect(() => {
    // the API needs a title and a content: a post with only one of them would fail on every tick
    if (!post.title.trim() || !post.content) return

    const timer = setTimeout(async () => {
      if (post.status === 'draft') {
        // the check only shows when the save went through
        if (await handleSave(false)) {
          setAutoSaved(true)
          setTimeout(() => setAutoSaved(false), 2000)
        }
      }
    }, 30000)

    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [post])

  const save = async (redirect: boolean, statusOverride?: 'draft' | 'published'): Promise<boolean> => {
    if (!post.title.trim()) {
      setError('title-required')
      return false
    }

    setSaving(true)
    setError(null)

    // Use status override if provided (for publish), otherwise use current post status
    const statusToSave = statusOverride ?? post.status

    try {
      const headers = buildHeaders(teamId)
      const response = await fetch(withBasePath(savedId.current ? `/api/v1/posts/${savedId.current}` : '/api/v1/posts'), {
        method: savedId.current ? 'PATCH' : 'POST',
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
          // published: the date chosen (a future one schedules the post), else now; a draft keeps the date it will go out with
          publishedAt: statusToSave === 'published' ? publishedAtFor(post) : post.publishedAt
        })
      })

      if (response.status === 409) throw new Error(t('slugTaken'))
      if (!response.ok) {
        const result = await response.json()
        throw new Error(result.error || t('saveFailed'))
      }

      const result = await response.json()
      savedId.current = result.data.id
      // the entity API does not write the links to the categories: they have their own request, once the post exists
      if (!sameIds(post.categoryIds, linkedCategories.current)) {
        try {
          await savePostCategoryIds(withBasePath, teamId, result.data.id, post.categoryIds)
          linkedCategories.current = post.categoryIds
        } catch (err) {
          throw new Error(t('categoriesSaveFailed', { error: err instanceof Error ? err.message : '' }))
        }
      }

      if (redirect) {
        router.push(`/dashboard/posts/${result.data.id}/edit`)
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
  const handleSave = async (redirect = true, statusOverride?: 'draft' | 'published') => {
    while (inflight.current) {
      if (redirect === false) return false
      await inflight.current
    }
    const run = save(redirect, statusOverride)
    inflight.current = run
    try {
      return await run
    } finally {
      inflight.current = null
    }
  }

  const handlePublish = async () => {
    await handleSave(true, 'published')
  }

  const scheduled = displayStatus(post) === 'scheduled'
  const goesOutLater = !!post.publishedAt && new Date(post.publishedAt) > new Date()

  return (
    <div className="relative h-[calc(100vh-7rem)] flex flex-col" data-cy="post-create-container">
      {/* Sub-topbar */}
      <header className="shrink-0 border-b border-border bg-background" data-cy="post-create-header">
        <div className="flex items-center justify-between h-12 px-4">
          <div className="flex items-center gap-4">
            <Link href="/dashboard/posts">
              <Button variant="ghost" size="sm" data-cy="post-create-back">
                <ArrowLeft className="h-4 w-4 mr-2" />
                {t('back')}
              </Button>
            </Link>
            <span
              className="text-sm text-muted-foreground"
              data-cy="post-create-status"
              data-cy-status={scheduled ? 'scheduled' : post.status === 'draft' ? 'new-draft' : 'new-post'}
            >
              {scheduled ? t('scheduledFor', { date: formatScheduled(post.publishedAt!, locale) }) : post.status === 'draft' ? t('newDraft') : t('newPost')}
            </span>
            {autoSaved && (
              <span className="text-xs text-green-600 flex items-center gap-1" data-cy="post-create-autosaved">
                <Check className="h-3 w-3" />
                {t('autoSaved')}
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowSidebar(!showSidebar)}
              data-cy="post-create-settings-toggle"
            >
              {showSidebar ? t('hideSettings') : t('showSettings')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleSave(true)}
              disabled={saving}
              data-cy="post-create-save"
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  <Save className="h-4 w-4 mr-2" />
                  {t('saveDraft')}
                </>
              )}
            </Button>
            <Button
              size="sm"
              onClick={handlePublish}
              disabled={saving}
              data-cy="post-create-publish"
            >
              <Eye className="h-4 w-4 mr-2" />
              {goesOutLater ? t('schedule') : t('publish')}
            </Button>
          </div>
        </div>
      </header>

      {/* Error Banner */}
      {error && (
        <div
          className="shrink-0 bg-destructive/10 border-b border-destructive/20 px-4 py-2 flex items-center justify-between"
          data-cy="post-create-error"
          data-cy-error={error}
        >
          <span className="text-sm text-destructive">
            {error === 'title-required' ? t('titleRequired') : error}
          </span>
          <Button variant="ghost" size="sm" onClick={() => setError(null)} data-cy="post-create-error-dismiss">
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
              data-cy="post-create-title"
            />
          </div>

          {/* Content Editor - fills remaining space */}
          <div className="flex-1 min-h-0 px-6 pb-6" data-cy="post-create-content">
            <WysiwygEditor
              value={post.content}
              onChange={(content) => setPost(prev => ({ ...prev, content }))}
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
              autoFocus
            />
          </div>
        </div>

        {/* Right Sidebar */}
        {showSidebar && (
          <div className="w-72 border-l border-border bg-background overflow-y-auto shrink-0" data-cy="post-create-settings">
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
                        setPost(prev => ({ ...prev, status: value }))
                      }
                    >
                      <SelectTrigger data-cy="post-create-status-select">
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
                    <Label htmlFor="post-create-published-at">{t('publishDate')}</Label>
                    <Input
                      id="post-create-published-at"
                      type="datetime-local"
                      value={toLocalInput(post.publishedAt)}
                      onChange={(e) => setPost(prev => ({ ...prev, publishedAt: fromLocalInput(e.target.value) }))}
                      data-cy="post-create-published-at"
                    />
                    <p className="text-xs text-muted-foreground">
                      {t('publishDateHint')}{timeZone ? ` ${t('timeZone', { timeZone })}` : ''}
                    </p>
                  </div>

                  {/* Slug */}
                  <div className="space-y-2">
                    <Label>{t('slug')}</Label>
                    <Input
                      value={post.slug}
                      onChange={(e) => setPost(prev => ({ ...prev, slug: e.target.value }))}
                      placeholder={t('slugPlaceholder')}
                      data-cy="post-create-slug"
                    />
                  </div>

                  {/* Excerpt */}
                  <div className="space-y-2">
                    <Label>{t('excerpt')}</Label>
                    <Textarea
                      value={post.excerpt}
                      onChange={(e) => setPost(prev => ({ ...prev, excerpt: e.target.value }))}
                      placeholder={t('excerptPlaceholder')}
                      rows={3}
                      data-cy="post-create-excerpt"
                    />
                  </div>

                  <TaxonomyFields
                    prefix="post-create"
                    categories={categories}
                    selected={post.categoryIds}
                    onSelect={(categoryIds) => setPost(prev => ({ ...prev, categoryIds }))}
                    tags={post.tagsText}
                    onTags={(tagsText) => setPost(prev => ({ ...prev, tagsText }))}
                    labels={{
                      categories: t('categories'), noCategories: t('noCategories'), createCategories: t('createCategories'),
                      categoriesFailed: t('categoriesFailed'), tags: t('tags'), tagsPlaceholder: t('tagsPlaceholder'), tagsHint: t('tagsHint'),
                    }}
                  />

                  {/* Featured Image */}
                  <div className="space-y-2" data-cy="post-create-featured-image">
                    <Label>{t('featuredImage')}</Label>
                    <FeaturedImageUpload
                      value={post.featuredImage}
                      onChange={(url) => setPost(prev => ({ ...prev, featuredImage: url }))}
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
                      onCheckedChange={(checked: boolean) => setPost(prev => ({ ...prev, featured: checked }))}
                      data-cy="post-create-featured-toggle"
                    />
                  </div>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
