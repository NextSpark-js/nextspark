'use client'

/**
 * Author Profile
 *
 * The profile of a blog author that the author page renders once the server knows the author exists: bio, social links
 * and all their published posts, fetched in the browser. An unknown username never gets here (the page answers for it).
 */

import { useState, useEffect } from 'react'
import Link from 'next/link'
import Image from 'next/image'
import { Twitter, Linkedin, Globe, User } from 'lucide-react'
import { PostCard } from '@/components/public/PostCard'
import { cn } from '@nextsparkjs/core/lib/utils'
import { withBasePath, withBasePathIfInApp } from '@nextsparkjs/core/lib/base-path'

interface Author {
  id: string
  name: string
  username: string
  bio: string | null
  image: string | null
  socialTwitter: string | null
  socialLinkedin: string | null
  socialWebsite: string | null
}

interface Post {
  id: string
  title: string
  slug: string
  excerpt: string | null
  featuredImage: string | null
  category: string | null
  publishedAt: string | null
  createdAt: string
}

interface Stats {
  totalPosts: number
}

interface AuthorProfileProps {
  username: string
  /** The name the server shows for the author (the username when the author has no name), as in the page title */
  name: string
  /** The loading text, read on the server in the page's locale */
  loadingText: string
  /** "{count} published posts" and its singular, read on the server in the page's locale; `{count}` is replaced here */
  postsCountText: string
  postsCountSingularText: string
  /** "Posts by <name>" and the text of an author with no posts, read on the server in the page's locale */
  postsByText: string
  noPostsText: string
  /** The text after the reading time of a post card, read on the server in the page's locale */
  minReadLabel: string
}

export function AuthorProfile({ username, name, loadingText, postsCountText, postsCountSingularText, postsByText, noPostsText, minReadLabel }: AuthorProfileProps) {
  const [author, setAuthor] = useState<Author | null>(null)
  const [posts, setPosts] = useState<Post[]>([])
  const [stats, setStats] = useState<Stats | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const fetchAuthorData = async () => {
      try {
        setLoading(true)
        setError(null)

        const response = await fetch(withBasePath(`/api/authors/${username}`), {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        })

        if (!response.ok) {
          if (response.status === 404) {
            throw new Error('Author not found')
          }
          throw new Error('Failed to load author profile')
        }

        const result = await response.json()
        setAuthor(result.data.author)
        setPosts(result.data.posts || [])
        setStats(result.data.stats)
      } catch (err) {
        console.error('Error fetching author:', err)
        setError(err instanceof Error ? err.message : 'Unable to load author profile')
      } finally {
        setLoading(false)
      }
    }

    fetchAuthorData()
  }, [username])

  // Calculate reading time
  const calculateReadingTime = (content: string | null): number => {
    if (!content) return 3
    const wordCount = content.split(/\s+/).length
    return Math.max(1, Math.ceil(wordCount / 200))
  }

  if (loading) {
    return (
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-center py-16">
          <div className="text-center">
            <div className="w-16 h-16 border-4 border-primary border-t-transparent rounded-full animate-spin mx-auto mb-4" />
            <p className="text-muted-foreground">{loadingText}</p>
          </div>
        </div>
      </div>
    )
  }

  if (error || !author) {
    return (
      <div className="max-w-4xl mx-auto">
        <div className="text-center py-16">
          <h2 className="text-2xl font-bold mb-2">Author Not Found</h2>
          <p className="text-muted-foreground mb-6">
            {error || 'The author you are looking for does not exist.'}
          </p>
          <Link
            href="/"
            className="inline-block px-6 py-3 bg-primary text-primary-foreground rounded-lg hover:bg-primary/90 transition-colors"
          >
            Back to Home
          </Link>
        </div>
      </div>
    )
  }

  return (
    <div className="max-w-4xl mx-auto">
      {/* Author Header */}
      <section className="py-12 border-b border-border">
        <div className="flex flex-col md:flex-row gap-8 items-start">
          {/* Avatar */}
          <div className="flex-shrink-0">
            {author.image ? (
              <Image
                src={withBasePathIfInApp(author.image)}
                alt={name}
                width={128}
                height={128}
                className="rounded-full"
              />
            ) : (
              <div className="w-32 h-32 rounded-full bg-gradient-to-br from-primary/20 to-primary/5 flex items-center justify-center">
                <User className="w-16 h-16 text-muted-foreground" />
              </div>
            )}
          </div>

          {/* Info */}
          <div className="flex-1">
            <h1 className="font-serif text-3xl md:text-4xl font-bold mb-2">
              {name}
            </h1>
            <p className="text-muted-foreground mb-4">@{author.username}</p>

            {author.bio && (
              <p className="text-lg mb-6 leading-relaxed">{author.bio}</p>
            )}

            {/* Social Links */}
            <div className="flex items-center gap-4">
              {author.socialTwitter && (
                <a
                  href={withBasePathIfInApp(author.socialTwitter)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Twitter className="w-4 h-4" />
                  <span className="sr-only">Twitter</span>
                </a>
              )}
              {author.socialLinkedin && (
                <a
                  href={withBasePathIfInApp(author.socialLinkedin)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Linkedin className="w-4 h-4" />
                  <span className="sr-only">LinkedIn</span>
                </a>
              )}
              {author.socialWebsite && (
                <a
                  href={withBasePathIfInApp(author.socialWebsite)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Globe className="w-4 h-4" />
                  <span className="sr-only">Website</span>
                </a>
              )}
            </div>

            {/* Stats */}
            {stats && (
              <div className="mt-6 inline-flex items-center gap-2 px-4 py-2 bg-muted rounded-full text-sm">
                <span className="text-muted-foreground">
                  {(stats.totalPosts === 1 ? postsCountSingularText : postsCountText).split('{count}').flatMap((part, i) => (i === 0 ? [part] : [<span key={i} className="font-semibold text-foreground">{stats.totalPosts}</span>, part]))}
                </span>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Author's Posts */}
      <section className="py-12">
        <h2 className="font-serif text-2xl font-bold mb-8">{postsByText}</h2>

        {posts.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <p>{noPostsText}</p>
          </div>
        ) : (
          <div className="grid gap-6 md:grid-cols-2">
            {posts.map((post) => (
              <PostCard
                key={post.id}
                id={post.id}
                title={post.title}
                slug={post.slug}
                excerpt={post.excerpt}
                featuredImage={post.featuredImage}
                category={post.category}
                categorySlug={post.category?.toLowerCase().replace(/\s+/g, '-') || null}
                authorName={name}
                authorUsername={author.username}
                authorAvatar={author.image}
                publishedAt={post.publishedAt || post.createdAt}
                readingTime={calculateReadingTime(post.excerpt)}
                variant="default"
                minReadLabel={minReadLabel}
              />
            ))}
          </div>
        )}
      </section>
    </div>
  )
}
