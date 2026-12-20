/**
 * The posts of a category or tag page: a server component, so the page sends no JavaScript of its own.
 */
import Link from 'next/link'
import type { ListedPost } from '@/lib/public-posts'

export function PostList({ posts, locale }: { posts: ListedPost[]; locale: string }) {
  return (
    <ul className="divide-y divide-border" data-cy="post-list">
      {posts.map(post => {
        const date = new Date(post.publishedAt ?? post.createdAt)
        return (
          <li key={post.id} className="py-6" data-cy={`post-list-item-${post.slug}`}>
            <h2 className="font-serif text-2xl font-bold mb-2">
              <Link href={`/posts/${encodeURIComponent(post.slug)}`} className="hover:text-primary transition-colors">{post.title}</Link>
            </h2>
            {post.excerpt && <p className="text-muted-foreground mb-2">{post.excerpt}</p>}
            <p className="text-sm text-muted-foreground">
              {post.authorName && <span>{post.authorName} · </span>}
              <time dateTime={date.toISOString()}>{date.toLocaleDateString(locale, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}</time>
            </p>
          </li>
        )
      })}
    </ul>
  )
}
