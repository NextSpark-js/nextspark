'use client'

/**
 * Featured Image Upload Component
 *
 * A simple single-image upload component for blog post featured images.
 * Supports drag & drop, click to upload, and preview.
 */

import * as React from 'react'
import NextImage from 'next/image'
import { X, Upload, Image as ImageIcon } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useMediaUpload } from '@nextsparkjs/core/hooks/useMediaUpload'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { cn } from '@nextsparkjs/core/lib/utils'
import { withBasePathIfInApp } from '@nextsparkjs/core/lib/base-path'

interface FeaturedImageUploadProps {
  value: string // URL string
  onChange: (url: string) => void
  disabled?: boolean
  className?: string
}

export function FeaturedImageUpload({
  value,
  onChange,
  disabled = false,
  className,
}: FeaturedImageUploadProps) {
  const t = useTranslations('posts.dashboard.editor.image')
  const upload = useMediaUpload()
  const [progress, setProgress] = React.useState(0)
  const [isDragOver, setIsDragOver] = React.useState(false)
  const isLoading = upload.isPending
  const [error, setError] = React.useState<string | null>(null)
  const inputRef = React.useRef<HTMLInputElement>(null)

  const handleFile = async (file: File) => {
    if (disabled) return

    // Validate file type
    if (!file.type.startsWith('image/')) {
      setError(t('notAnImage'))
      return
    }

    // Validate file size (max 5MB)
    if (file.size > 5 * 1024 * 1024) {
      setError(t('tooBig'))
      return
    }

    setError(null)
    setProgress(0)
    try {
      // The file goes to the media library (local, Vercel Blob or S3, as the project is set up); the post stores the URL it answers
      const { urls } = await upload.mutateAsync({ files: [file], onProgress: setProgress })
      onChange(urls[0])
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('failed'))
    }
  }

  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault()
    if (!disabled) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)
  }

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault()
    setIsDragOver(false)

    if (!disabled && e.dataTransfer.files?.[0]) {
      handleFile(e.dataTransfer.files[0])
    }
  }

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files?.[0]) {
      handleFile(e.target.files[0])
    }
  }

  const openFileDialog = () => {
    if (!disabled) {
      inputRef.current?.click()
    }
  }

  const removeImage = () => {
    if (!disabled) {
      onChange('')
      setError(null)
    }
  }

  // A stored URL (http(s) or a path of this app); a draft saved by an older version may still hold a blob: URL, which shows nothing
  const hasImage = Boolean(value) && !value.startsWith('blob:')

  return (
    <div className={cn('w-full space-y-2', className)} data-cy="featured-image-container">
      {hasImage ? (
        // Image Preview
        <div className="relative aspect-video rounded-lg overflow-hidden border border-border bg-muted" data-cy="featured-image-preview">
          <NextImage
            src={withBasePathIfInApp(value)}
            alt={t('preview')}
            fill
            className="object-cover"
          />
          {/* Remove button */}
          <Button
            variant="destructive"
            size="icon"
            className="absolute top-2 right-2 h-8 w-8"
            onClick={removeImage}
            disabled={disabled}
            data-cy="featured-image-remove"
          >
            <X className="h-4 w-4" />
          </Button>
        </div>
      ) : (
        // Upload Area
        <div
          className={cn(
            'relative aspect-video border-2 border-dashed rounded-lg transition-colors cursor-pointer',
            isDragOver && 'border-primary bg-primary/5',
            !isDragOver && 'border-muted-foreground/25 hover:border-primary/50',
            disabled && 'opacity-50 cursor-not-allowed',
            isLoading && 'animate-pulse'
          )}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={openFileDialog}
          data-cy="featured-image-dropzone"
        >
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            {isLoading ? (
              <div className="flex flex-col items-center gap-2" data-cy="featured-image-loading">
                <div className="h-8 w-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                <p className="text-xs text-muted-foreground" data-cy="featured-image-progress">{t('uploading', { percent: Math.round(progress * 100) })}</p>
              </div>
            ) : (
              <>
                <ImageIcon className="h-8 w-8 text-muted-foreground mb-2" />
                <p className="text-sm text-muted-foreground text-center px-4">
                  <span className="font-medium text-primary">{t('clickToUpload')}</span>
                  {' '}{t('orDragAndDrop')}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {t('formats')}
                </p>
              </>
            )}
          </div>

          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            onChange={handleInputChange}
            className="sr-only"
            disabled={disabled || isLoading}
            data-cy="featured-image-input"
          />
        </div>
      )}

      {/* Error message */}
      {error && (
        <p className="text-xs text-destructive" data-cy="featured-image-error">{error}</p>
      )}
    </div>
  )
}

export default FeaturedImageUpload
