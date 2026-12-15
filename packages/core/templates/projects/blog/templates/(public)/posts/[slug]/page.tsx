/**
 * Blog Post Page
 *
 * Clean, minimal single post view with reading progress bar,
 * centered content, and optimized typography.
 *
 * Rendered on the server: the published post is read here, so the HTML carries its content and metadata,
 * and a slug with no published post is a not-found. Only the reading progress bar and the date (locale) are client islands.
 *
 * Cache Components: the post is read with cached functions (lib/public-posts.ts), and the page renders in place (#724): no
 * Suspense boundary of the layouts around it, which would move a long post into a hidden segment at the end of the document.
 * The newest posts are prerendered (`generateStaticParams`); a post published later renders on its first visit and is stored
 * from then on. A slug with no published post never gets here: the request hook answers it with a 404.
 */
import type { Metadata } from 'next'
import { notFound } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { ArrowLeft, Calendar, Clock, Share2, Bookmark } from 'lucide-react'
import { lazyImages } from '@/lib/lazy-images'
import { sanitizeBlockHtml } from '@nextsparkjs/core/lib/blocks/sanitize-html'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { pageMetadata } from '@nextsparkjs/core/lib/seo/page-metadata'
import { JsonLd } from '@nextsparkjs/core/lib/seo/json-ld'
import { resolveAppUrl } from '@nextsparkjs/core/lib/utils/base-url'
import { ARTICLE_CSS } from '@/lib/article-css'
import { modifiedAt, postJsonLd } from '@/lib/json-ld'
import { renderPostContent } from '@/lib/post-content'
import { renderInPlace } from '@nextsparkjs/core/lib/render-in-place'
import { PLACEHOLDER_SLUG, getPostAuthor, getPostCategories, getPublishedPostBySlug, getRelatedPosts, getStaticPostSlugs, tagsOf } from '@/lib/public-posts'
import { ReadingProgress } from '@/components/public/ReadingProgress'
import { PostDate } from '@/components/public/PostDate'
import { plainText } from '@/lib/plain-text'
import { AuthorBio } from '@/components/public/AuthorBio'
import { RelatedPosts } from '@/components/public/RelatedPosts'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { withBasePathIfInApp } from '@nextsparkjs/core/lib/base-path'

interface PageProps {
  params: Promise<{
    slug: string
  }>
}

function calculateReadTime(content: string): number {
  const wordsPerMinute = 200
  const text = content.replace(/<[^>]*>/g, '')
  const words = text.split(/\s+/).filter(Boolean).length
  return Math.max(1, Math.ceil(words / wordsPerMinute))
}

function postDescription(post: { excerpt: string | null; content: string }): string {
  if (post.excerpt) return post.excerpt
  const text = plainText(post.content)
  return text.length > 160 ? `${text.slice(0, 157)}...` : text
}

// The post renders in its place in the HTML, not in a hidden segment (core's docs, "Rendering a page in place"): the layouts put no
// boundary around it, so the page must be complete without request data, and `generateStaticParams` gives Next.js its params.
renderInPlace('/posts/[slug]')
// A read left for request time (a build with no database, lib/build-phase-read) blocks the route, which Next.js accepts only with `instant = false`
export const instant = false

export async function generateStaticParams() {
  return (await getStaticPostSlugs()).map(slug => ({ slug }))
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params
  const post = slug === PLACEHOLDER_SLUG ? null : await getPublishedPostBySlug(slug)
  if (!post) return { title: 'Post not found', robots: { index: false } }
  return pageMetadata({
    title: post.title,
    description: postDescription(post),
    path: `/posts/${encodeURIComponent(post.slug)}`,
    type: 'article',
    image: post.featuredImage,
    publishedTime: post.publishedAt ?? post.createdAt,
    modifiedTime: modifiedAt(post),
  })
}

export default async function PostPage({ params }: PageProps) {
  const { slug } = await params
  const post = slug === PLACEHOLDER_SLUG ? null : await getPublishedPostBySlug(slug)

  if (!post) {
    notFound()
  }

  const [t, relatedPosts, author, categories] = await Promise.all([getPublicTranslations('blog'), getRelatedPosts(post.id), getPostAuthor(post.userId), getPostCategories(post.id)])
  const tags = tagsOf(post.tags)
  const socialLinks = [
    { type: 'twitter' as const, url: author?.socialTwitter },
    { type: 'linkedin' as const, url: author?.socialLinkedin },
    { type: 'website' as const, url: author?.socialWebsite },
  ].flatMap(({ type, url }) => (url ? [{ type, url }] : []))

  const readTime = calculateReadTime(post.content)
  const bodyHtml = await renderPostContent(post.content)

  return (
    <>
      {/* Reading Progress Bar */}
      <ReadingProgress />
      <JsonLd
        data={postJsonLd({
          post,
          author,
          description: postDescription(post),
          origin: resolveAppUrl().replace(/\/+$/, ''),
          basePath: (process.env.__NEXT_ROUTER_BASEPATH || '').replace(/\/+$/, ''),
        })}
      />

      <article className="max-w-4xl mx-auto">
        {/* Back Link */}
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground mb-8 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          {t('post.backToBlog')}
        </Link>

        {/* Article Header */}
        <header className="mb-8 text-center">
          {/* Categories and tags: links to their pages (server-rendered, no client code) */}
          {(categories.length > 0 || tags.length > 0) && (
            <div className="flex flex-wrap justify-center gap-2 mb-4" data-cy="post-taxonomy">
              {categories.map(category => (
                <Link
                  key={category.slug}
                  href={`/category/${encodeURIComponent(category.slug)}`}
                  className="inline-block px-3 py-1 text-xs font-semibold rounded-full bg-primary/10 text-primary hover:bg-primary/20 transition-colors"
                  data-cy="post-category"
                >
                  {category.name}
                </Link>
              ))}
              {tags.map(tag => (
                <Link
                  key={tag}
                  href={`/tag/${encodeURIComponent(tag)}`}
                  className="inline-block px-3 py-1 text-xs rounded-full border border-border text-muted-foreground hover:text-foreground transition-colors"
                  data-cy="post-tag"
                >
                  #{tag}
                </Link>
              ))}
            </div>
          )}

          {/* Title */}
          <h1 className="font-serif text-3xl md:text-4xl lg:text-5xl font-bold tracking-tight mb-6 leading-tight">
            {post.title}
          </h1>

          {/* Excerpt */}
          {post.excerpt && (
            <p className="text-lg md:text-xl text-muted-foreground mb-6 max-w-2xl mx-auto">
              {post.excerpt}
            </p>
          )}

          {/* Meta */}
          <div className="flex items-center justify-center gap-4 text-sm text-muted-foreground">
            <span className="flex items-center gap-1.5">
              <Calendar className="w-4 h-4" />
              <PostDate value={post.publishedAt ?? post.createdAt} />
            </span>
            <span className="text-border">|</span>
            <span className="flex items-center gap-1.5">
              <Clock className="w-4 h-4" />
              {readTime} {t('meta.minRead')}
            </span>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-center gap-2 mt-6">
            <Button variant="ghost" size="sm" className="text-muted-foreground">
              <Share2 className="w-4 h-4 mr-1.5" />
              {t('post.share')}
            </Button>
            <Button variant="ghost" size="sm" className="text-muted-foreground">
              <Bookmark className="w-4 h-4 mr-1.5" />
              {t('post.save')}
            </Button>
          </div>
        </header>

        {/* Featured Image */}
        {post.featuredImage && (
          <figure className="mb-12">
            <div className="aspect-[21/9] relative overflow-hidden rounded-xl">
              <Image
                src={withBasePathIfInApp(post.featuredImage)}
                alt={post.title}
                fill
                className="object-cover"
                priority
                sizes="(max-width: 768px) 100vw, 896px"
              />
            </div>
          </figure>
        )}

        {/* Article Content */}
        {/* The post body's typography, inline: a stylesheet import would be preloaded by every page that links to a post (#552) */}
        <style>{ARTICLE_CSS}</style>
        <div className="article-content">
          <div dangerouslySetInnerHTML={{ __html: lazyImages(sanitizeBlockHtml(bodyHtml)) }} />
        </div>

        {/* Divider */}
        <hr className="my-12 border-border" />

        {/* Author Bio: the post's own author, from the profile (no card for a post with no author) */}
        {author && (
          <AuthorBio
            name={author.name}
            username={author.username}
            bio={author.bio}
            avatar={author.image}
            socialLinks={socialLinks}
            moreLinkLabel={t('post.moreArticles')}
          />
        )}

        {/* Related Posts */}
        {relatedPosts.length > 0 && (
          <div className="mt-12">
            <RelatedPosts
              posts={relatedPosts.map(p => ({
                id: p.id,
                title: p.title,
                slug: p.slug,
                featuredImage: p.featuredImage,
                readingTime: p.content ? calculateReadTime(p.content) : 5,
              }))}
              title={t('post.related')}
              minReadLabel={t('meta.minRead')}
            />
          </div>
        )}

        {/* Bottom Navigation */}
        <nav className="mt-12 pt-8 border-t border-border flex justify-between">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-sm text-primary hover:underline"
          >
            <ArrowLeft className="w-4 h-4" />
            {t('post.backToAll')}
          </Link>
        </nav>
      </article>
    </>
  )
}
