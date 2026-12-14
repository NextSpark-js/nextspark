/**
 * The authors grid of /authors, rendered on the server (#725): every author is a real link in the HTML.
 */
import Link from 'next/link'
import Image from 'next/image'
import { User } from 'lucide-react'
import { withBasePathIfInApp } from '@nextsparkjs/core/lib/base-path'
import type { AuthorListItem } from '@/lib/public-posts'

export function AuthorsList({ authors, emptyText, postLabel, postsLabel }: { authors: AuthorListItem[]; emptyText: string; postLabel: string; postsLabel: string }) {
  return (
    <section className="py-12">
      {authors.length === 0 ? (
        <div className="text-center py-12 text-muted-foreground">
          <p>{emptyText}</p>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
          {authors.map(author => (
            <Link
              key={author.id}
              href={`/author/${encodeURIComponent(author.username)}`}
              className="group block p-6 bg-card border border-border rounded-xl hover:border-primary/50 hover:shadow-lg transition-all"
            >
              <div className="flex justify-center mb-4">
                {author.image ? (
                  <Image src={withBasePathIfInApp(author.image)} alt={author.name || author.username} width={80} height={80} className="rounded-full" />
                ) : (
                  <div className="w-20 h-20 rounded-full bg-gradient-to-br from-primary/20 to-primary/5 flex items-center justify-center">
                    <User className="w-10 h-10 text-muted-foreground" />
                  </div>
                )}
              </div>
              <div className="text-center">
                <h2 className="font-serif text-xl font-bold group-hover:text-primary transition-colors">{author.name?.trim() || author.username}</h2>
                <p className="text-sm text-muted-foreground mb-3">@{author.username}</p>
                {author.bio && <p className="text-sm text-muted-foreground line-clamp-2 mb-4">{author.bio}</p>}
                <div className="inline-flex items-center gap-2 px-3 py-1 bg-muted rounded-full text-xs">
                  <span className="font-semibold">{author.postCount}</span>
                  <span className="text-muted-foreground">{author.postCount === 1 ? postLabel : postsLabel}</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      )}
    </section>
  )
}
