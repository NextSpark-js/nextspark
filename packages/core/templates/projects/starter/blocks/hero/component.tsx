import React from 'react'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { cn } from '@nextsparkjs/core/lib/utils'
import { buildSectionClasses, resolveMediaUrl } from '@nextsparkjs/core/types/blocks'
import type { HeroBlockProps } from './schema'
import { withBasePathIfInApp } from '@nextsparkjs/core/lib/base-path'

/**
 * Hero Block Component
 *
 * Props from 3-tab structure:
 * - Content: title, content, cta
 * - Design: backgroundColor, backgroundImage, textColor
 * - Advanced: className, id
 */
export function HeroBlock({
  // Base content props
  title,
  content,
  cta,
  // Base design props
  backgroundColor,
  // Hero-specific design
  backgroundImage,
  textColor = 'light',
  // Base advanced props
  className,
  id,
  // Legacy props for backward compatibility
  ...legacyProps
}: HeroBlockProps & {
  ctaText?: string
  ctaLink?: string
  subtitle?: string
  description?: string
}) {
  // Handle legacy CTA format (ctaText, ctaLink) for backward compatibility
  const ctaConfig = cta || (legacyProps.ctaText ? {
    text: legacyProps.ctaText,
    link: legacyProps.ctaLink || '#',
    target: '_self' as const,
  } : undefined)

  // Handle legacy subtitle/description props for backward compatibility
  const displayContent = content || legacyProps.subtitle || legacyProps.description

  // Resolve media ref to URL (handles both legacy string and new object format)
  const backgroundImageUrl = resolveMediaUrl(backgroundImage)

  // Without an image or a background color the text has nothing to contrast with: the theme's own colors stand in
  // (primary for light text, muted for dark), so the title is readable in the light and the dark theme; the button
  // is the secondary one there, since a primary button would be the color of its own background
  const hasBackground = Boolean(backgroundImageUrl) || (backgroundColor !== undefined && backgroundColor !== 'transparent')
  const textClasses = hasBackground
    ? textColor === 'light' ? 'text-white' : 'text-gray-900'
    : textColor === 'light' ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground'

  // Build section classes with background and custom className
  const sectionClasses = buildSectionClasses(
    cn('relative flex min-h-[600px] items-center justify-center overflow-hidden px-4 py-20', textClasses),
    { backgroundColor: hasBackground ? backgroundColor : undefined, className }
  )

  return (
    <section id={id} className={sectionClasses} data-cy="block-hero">
      {/* Background Image */}
      {backgroundImageUrl && (
        <div
          className="absolute inset-0 z-0"
          style={{
            backgroundImage: `url(${withBasePathIfInApp(backgroundImageUrl)})`,
            backgroundSize: 'cover',
            backgroundPosition: 'center',
          }}
        >
          <div className="absolute inset-0 bg-black/40" />
        </div>
      )}

      {/* Content */}
      <div className="container relative z-10 mx-auto max-w-4xl text-center">
        {title && (
          <h1 className="mb-6 text-5xl font-bold leading-tight @md:text-6xl @lg:text-7xl">
            {title}
          </h1>
        )}

        {displayContent && (
          <p className="mb-8 text-xl @md:text-2xl opacity-90">
            {displayContent}
          </p>
        )}

        {ctaConfig && (
          <Button asChild size="lg" variant={hasBackground ? undefined : 'secondary'} className="text-lg px-8 py-6">
            <a
              href={withBasePathIfInApp(ctaConfig.link)}
              target={ctaConfig.target}
              rel={ctaConfig.target === '_blank' ? 'noopener noreferrer' : undefined}
            >
              {ctaConfig.text}
            </a>
          </Button>
        )}
      </div>
    </section>
  )
}

// The generated block registry imports this as the module's default.
export default HeroBlock
