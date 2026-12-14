/**
 * Author Profile
 *
 * The profile of a blog author, rendered on the server (#725): the `<h1>`, the bio, the social links and the author's
 * published posts are in the HTML with real links. The page reads the profile (lib/public-posts.ts) and an unknown
 * username never gets here (the page answers for it).
 */
import Image from 'next/image'
import { Twitter, Linkedin, Globe, User } from 'lucide-react'
import { PostCards } from '@/components/public/PostFeed'
import { withBasePathIfInApp } from '@nextsparkjs/core/lib/base-path'
import type { AuthorProfileData } from '@/lib/public-posts'

type Translate = Parameters<typeof PostCards>[0]['t']

export function AuthorProfile({ profile, t }: { profile: AuthorProfileData; t: Translate }) {
  const { author, posts, totalPosts } = profile
  const name = author.name
  const count = (totalPosts === 1 ? t('author.postsCountSingular', { count: totalPosts }) : t('author.postsCount', { count: totalPosts }))
  const socials = [
    { url: author.socialTwitter, label: 'Twitter', Icon: Twitter },
    { url: author.socialLinkedin, label: 'LinkedIn', Icon: Linkedin },
    { url: author.socialWebsite, label: 'Website', Icon: Globe },
  ].filter(s => !!s.url)
  return (
    <div className="max-w-4xl mx-auto">
      <section className="py-12 border-b border-border">
        <div className="flex flex-col md:flex-row gap-8 items-start">
          <div className="flex-shrink-0">
            {author.image ? (
              <Image src={withBasePathIfInApp(author.image)} alt={name} width={128} height={128} className="rounded-full" />
            ) : (
              <div className="w-32 h-32 rounded-full bg-gradient-to-br from-primary/20 to-primary/5 flex items-center justify-center">
                <User className="w-16 h-16 text-muted-foreground" />
              </div>
            )}
          </div>
          <div className="flex-1">
            <h1 className="font-serif text-3xl md:text-4xl font-bold mb-2">{name}</h1>
            <p className="text-muted-foreground mb-4">@{author.username}</p>
            {author.bio && <p className="text-lg mb-6 leading-relaxed">{author.bio}</p>}
            <div className="flex items-center gap-4">
              {socials.map(({ url, label, Icon }) => (
                <a
                  key={label}
                  href={withBasePathIfInApp(url!)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground transition-colors"
                >
                  <Icon className="w-4 h-4" />
                  <span className="sr-only">{label}</span>
                </a>
              ))}
            </div>
            <div className="mt-6 inline-flex items-center gap-2 px-4 py-2 bg-muted rounded-full text-sm">
              <span className="text-muted-foreground">{count}</span>
            </div>
          </div>
        </div>
      </section>

      <section className="py-12">
        <h2 className="font-serif text-2xl font-bold mb-8">{t('author.postsBy', { name })}</h2>
        {posts.length === 0 ? (
          <div className="text-center py-12 text-muted-foreground">
            <p>{t('author.noPosts')}</p>
          </div>
        ) : (
          <PostCards posts={posts.map(p => ({ ...p, authorName: name, authorUsername: author.username, authorImage: author.image }))} featured={false} t={t} headingless />
        )}
      </section>
    </div>
  )
}
