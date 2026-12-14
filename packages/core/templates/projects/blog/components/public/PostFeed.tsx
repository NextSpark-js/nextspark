/**
 * The post list of the home (`/`) and its pages (`/page/2`), rendered on the server (#725): the HTML carries the `<h1>`,
 * every post card with its links and the previous/next page links, so a crawler or an assistant reading without
 * JavaScript sees the posts. The read is cached (lib/public-posts.ts); no state, no fetch, no effect.
 */
import Link from 'next/link'
import { getPublicTranslations } from '@nextsparkjs/core/lib/i18n/public-translations'
import { PostCard } from '@/components/public/PostCard'
import { POSTS_PAGE_SIZE, type PostListItem } from '@/lib/public-posts'

export const pagePath = (page: number) => (page <= 1 ? '/' : `/page/${page}`)
export const lastPage = (total: number) => Math.max(1, Math.ceil(total / POSTS_PAGE_SIZE))
const iso = (value: Date | string | null) => (value ? (value instanceof Date ? value.toISOString() : value) : null)

/** `headingless`: the cards are under a heading of the page already (the author's posts), so no "Recent posts" h2 and two columns. */
export function PostCards({ posts, featured, t, headingless = false }: { posts: PostListItem[]; featured: boolean; t: Awaited<ReturnType<typeof getPublicTranslations>>; headingless?: boolean }) {
  const card = (post: PostListItem, variant: 'featured' | 'default') => (
    <PostCard
      key={post.id}
      id={post.id}
      title={post.title}
      slug={post.slug}
      excerpt={post.excerpt}
      featuredImage={post.featuredImage}
      category={post.category}
      categorySlug={post.category?.toLowerCase().replace(/\s+/g, '-') || null}
      authorName={post.authorName || t('meta.anonymous')}
      authorUsername={post.authorUsername || undefined}
      authorAvatar={post.authorImage || undefined}
      publishedAt={iso(post.publishedAt ?? post.createdAt)}
      readingTime={post.readingTime}
      variant={variant}
      minReadLabel={t('meta.minRead')}
    />
  )
  const [first, ...rest] = posts
  const grid = featured ? rest : posts
  return (
    <>
      {featured && first && <section className="mb-12">{card(first, 'featured')}</section>}
      {grid.length > 0 && (
        <section className={headingless ? '' : 'mb-12'}>
          {!headingless && <h2 className="font-serif text-2xl font-bold mb-6">{t('publicFeed.recentPosts')}</h2>}
          <div className={headingless ? 'grid gap-6 md:grid-cols-2' : 'grid gap-6 md:grid-cols-2 lg:grid-cols-3'}>{grid.map(post => card(post, 'default'))}</div>
        </section>
      )}
    </>
  )
}

export async function PostFeed({ page, posts, total }: { page: number; posts: PostListItem[]; total: number }) {
  const t = await getPublicTranslations('blog')
  const last = lastPage(total)
  const link = 'px-6 py-3 text-sm font-medium bg-muted hover:bg-muted/80 text-foreground rounded-full transition-colors'
  return (
    <div className="max-w-6xl mx-auto">
      <section className="text-center py-12 mb-8">
        <h1 className="font-serif text-4xl md:text-5xl font-bold mb-4 tracking-tight">{t('publicFeed.title')}</h1>
        <p className="text-xl text-muted-foreground max-w-2xl mx-auto">{t('publicFeed.subtitle')}</p>
      </section>

      {posts.length === 0 ? (
        <div className="text-center py-16">
          <h2 className="text-xl font-medium text-muted-foreground mb-2">{t('publicFeed.noResults')}</h2>
          <p className="text-muted-foreground">{t('noPostsDescription')}</p>
        </div>
      ) : (
        <PostCards posts={posts} featured={page === 1} t={t} />
      )}

      {last > 1 && (
        <nav aria-label={t('publicFeed.pagination')} className="flex items-center justify-center gap-3 py-8">
          {page > 1 && (
            <Link href={pagePath(page - 1)} rel="prev" className={link}>
              {t('publicFeed.newer')}
            </Link>
          )}
          <span className="text-sm text-muted-foreground">{t('publicFeed.pageOf', { page, last })}</span>
          {page < last && (
            <Link href={pagePath(page + 1)} rel="next" className={link}>
              {t('publicFeed.older')}
            </Link>
          )}
        </nav>
      )}
    </div>
  )
}
