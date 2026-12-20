'use client'

/**
 * Categories (the team's, as checkboxes) and tags (free text, separated by commas) of a post, for the side panel of the
 * create and edit pages. 
 */
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { Label } from '@nextsparkjs/core/components/ui/label'
import { Input } from '@nextsparkjs/core/components/ui/input'
import type { CategoryOption } from '@/lib/post-taxonomy'

interface Props {
  /** `post-create` or `post-edit`: the prefix of the `data-cy` attributes */
  prefix: string
  /** null while they load; an Error when they could not be read */
  categories: CategoryOption[] | null | Error
  selected: string[]
  onSelect: (ids: string[]) => void
  tags: string
  onTags: (text: string) => void
}

export function TaxonomyFields({ prefix, categories, selected, onSelect, tags, onTags }: Props) {
  const t = useTranslations('posts.dashboard.editor')
  const toggle = (id: string, on: boolean) => onSelect(on ? [...selected, id] : selected.filter(item => item !== id))
  return (
    <>
      <div className="space-y-2" data-cy={`${prefix}-categories`}>
        <Label>{t('categories')}</Label>
        {categories instanceof Error ? (
          <p className="text-xs text-destructive">{t('categoriesFailed')}</p>
        ) : categories && categories.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {t('noCategories')}{' '}
            <Link href="/dashboard/categories" className="underline">{t('createCategories')}</Link>
          </p>
        ) : (
          <ul className="space-y-1">
            {(categories ?? []).map(category => (
              <li key={category.id}>
                <label className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={selected.includes(category.id)}
                    onChange={e => toggle(category.id, e.target.checked)}
                    data-cy={`${prefix}-category-${category.id}`}
                  />
                  {category.name}
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="space-y-2">
        <Label htmlFor={`${prefix}-tags`}>{t('tags')}</Label>
        <Input id={`${prefix}-tags`} value={tags} onChange={e => onTags(e.target.value)} placeholder={t('tagsPlaceholder')} data-cy={`${prefix}-tags`} />
        <p className="text-xs text-muted-foreground">{t('tagsHint')}</p>
      </div>
    </>
  )
}
