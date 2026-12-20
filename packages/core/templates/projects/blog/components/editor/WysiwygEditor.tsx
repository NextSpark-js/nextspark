'use client'

/**
 * WYSIWYG Editor Component
 *
 * A rich text editor built with native contentEditable.
 * Provides formatting, markdown shortcuts, and a clean interface.
 *
 * Formatting uses document.execCommand. Stored HTML, and markup pasted or
 * dropped in, is sanitised before it reaches the DOM, in the editable area and
 * in the preview.
 */

import { useRef, useCallback, useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { cn } from '@nextsparkjs/core/lib/utils'
import { Button } from '@nextsparkjs/core/components/ui/button'
import { postHtmlHasUnsafeMarkup, sanitizePostHtml } from '@/lib/sanitize-post-html'
import {
  Bold,
  Italic,
  Underline,
  Strikethrough,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  Quote,
  Code,
  Link as LinkIcon,
  Image,
  Minus,
  Undo,
  Redo,
  Eye,
  EyeOff
} from 'lucide-react'

interface WysiwygEditorProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
  minHeight?: string
  autoFocus?: boolean
}

interface ToolbarButton {
  icon: React.ReactNode
  command: string
  value?: string
  label: string
}

const TOOLBAR_GROUPS: ToolbarButton[][] = [
  [
    { icon: <Undo className="h-4 w-4" />, command: 'undo', label: 'undo' },
    { icon: <Redo className="h-4 w-4" />, command: 'redo', label: 'redo' },
  ],
  [
    { icon: <Bold className="h-4 w-4" />, command: 'bold', label: 'bold' },
    { icon: <Italic className="h-4 w-4" />, command: 'italic', label: 'italic' },
    { icon: <Underline className="h-4 w-4" />, command: 'underline', label: 'underline' },
    { icon: <Strikethrough className="h-4 w-4" />, command: 'strikeThrough', label: 'strikeThrough' },
  ],
  [
    { icon: <Heading2 className="h-4 w-4" />, command: 'formatBlock', value: 'h2', label: 'heading2' },
    { icon: <Heading3 className="h-4 w-4" />, command: 'formatBlock', value: 'h3', label: 'heading3' },
  ],
  [
    { icon: <List className="h-4 w-4" />, command: 'insertUnorderedList', label: 'bulletList' },
    { icon: <ListOrdered className="h-4 w-4" />, command: 'insertOrderedList', label: 'numberedList' },
    { icon: <Quote className="h-4 w-4" />, command: 'formatBlock', value: 'blockquote', label: 'quote' },
  ],
  [
    { icon: <Code className="h-4 w-4" />, command: 'formatBlock', value: 'pre', label: 'codeBlock' },
    { icon: <LinkIcon className="h-4 w-4" />, command: 'createLink', label: 'link' },
    { icon: <Image className="h-4 w-4" />, command: 'insertImage', label: 'image' },
    { icon: <Minus className="h-4 w-4" />, command: 'insertHorizontalRule', label: 'horizontalLine' },
  ],
]

/** The caret position under a point, so a drop lands where the pointer is. */
function rangeAtPoint(x: number, y: number): Range | null {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const position = doc.caretPositionFromPoint?.(x, y)
  if (position) {
    const range = document.createRange()
    range.setStart(position.offsetNode, position.offset)
    range.collapse(true)
    return range
  }
  return doc.caretRangeFromPoint?.(x, y) ?? null
}

export function WysiwygEditor({
  value,
  onChange,
  placeholder: placeholderProp,
  className,
  minHeight = '400px',
  autoFocus = false,
}: WysiwygEditorProps) {
  const t = useTranslations('posts.dashboard.editor.toolbar')
  const placeholder = placeholderProp ?? t('placeholder')
  const editorRef = useRef<HTMLDivElement>(null)
  const [isPreview, setIsPreview] = useState(false)
  const [isFocused, setIsFocused] = useState(false)
  const isComposing = useRef(false)

  // Fill the editable area. A value from outside (a loaded post) always goes in
  // sanitised, and so does the value when leaving the preview mounts a new,
  // empty area. One the area produced itself (typing, a paste, a command) is
  // replaced only when sanitising would change it: rewriting it for a mere
  // re-serialisation would move the caret to the start.
  useEffect(() => {
    if (editorRef.current && !isComposing.current) {
      if (editorRef.current.innerHTML !== value || postHtmlHasUnsafeMarkup(value)) {
        editorRef.current.innerHTML = sanitizePostHtml(value)
      }
    }
  }, [value, isPreview])

  // Auto focus
  useEffect(() => {
    if (autoFocus && editorRef.current) {
      editorRef.current.focus()
    }
  }, [autoFocus])

  const handleInput = useCallback(() => {
    if (editorRef.current && !isComposing.current) {
      const html = editorRef.current.innerHTML
      onChange(html)
    }
  }, [onChange])

  // Markup pasted or dropped in that sanitising would change goes in sanitised,
  // in place of the browser's own insertion. Replacing it once it is in the
  // editable area is too late: an attribute such as onerror fires as soon as
  // the element is in the document. Anything else keeps the browser's paste
  // and drop, which is also how text moves within the editor.
  const handlePaste = useCallback((e: React.ClipboardEvent) => {
    const html = e.clipboardData.getData('text/html')
    if (!postHtmlHasUnsafeMarkup(html)) return
    e.preventDefault()
    document.execCommand('insertHTML', false, sanitizePostHtml(html))
  }, [])

  const handleDrop = useCallback((e: React.DragEvent) => {
    const html = e.dataTransfer.getData('text/html')
    if (!postHtmlHasUnsafeMarkup(html)) return
    e.preventDefault()
    const range = rangeAtPoint(e.clientX, e.clientY)
    if (range) {
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
    }
    document.execCommand('insertHTML', false, sanitizePostHtml(html))
  }, [])

  const insertImage = useCallback((img: HTMLImageElement) => {
    editorRef.current?.focus()
    document.execCommand('insertHTML', false, img.outerHTML)
    if (editorRef.current) onChange(editorRef.current.innerHTML)
  }, [onChange])

  const execCommand = useCallback((command: string, value?: string) => {
    if (command === 'createLink') {
      const url = prompt(t('enterUrl'))
      if (url) {
        document.execCommand('createLink', false, url)
      }
    } else if (command === 'insertImage') {
      // an image without a description is not inserted: the alt text is what a search engine and a screen reader read
      const url = prompt(t('enterImageUrl'))?.trim()
      const alt = url ? prompt(t('enterImageAlt'))?.trim() : ''
      if (url && alt) {
        const img = document.createElement('img')
        img.src = url
        img.alt = alt
        img.setAttribute('loading', 'lazy')
        img.setAttribute('decoding', 'async')
        // the size, when the browser can read it, so the page does not jump when the image arrives
        const probe = new window.Image() // `Image` is the toolbar icon here
        let inserted = false
        const insert = () => {
          if (inserted) return
          inserted = true
          if (probe.naturalWidth && probe.naturalHeight) { img.setAttribute('width', String(probe.naturalWidth)); img.setAttribute('height', String(probe.naturalHeight)) }
          insertImage(img)
        }
        probe.onload = insert
        probe.onerror = insert
        setTimeout(insert, 3000) // a slow host does not hold the insertion back
        probe.src = url
        return
      }
    } else if (command === 'formatBlock' && value) {
      document.execCommand('formatBlock', false, `<${value}>`)
    } else {
      document.execCommand(command, false, value)
    }

    // Update content after command
    if (editorRef.current) {
      onChange(editorRef.current.innerHTML)
    }

    // Keep focus on editor
    editorRef.current?.focus()
  }, [onChange, t, insertImage])

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    // Keyboard shortcuts
    if (e.ctrlKey || e.metaKey) {
      switch (e.key.toLowerCase()) {
        case 'b':
          e.preventDefault()
          execCommand('bold')
          break
        case 'i':
          e.preventDefault()
          execCommand('italic')
          break
        case 'u':
          e.preventDefault()
          execCommand('underline')
          break
        case 'z':
          if (e.shiftKey) {
            e.preventDefault()
            execCommand('redo')
          } else {
            e.preventDefault()
            execCommand('undo')
          }
          break
      }
    }

    // Markdown shortcuts on space
    if (e.key === ' ' && editorRef.current) {
      const selection = window.getSelection()
      if (selection && selection.anchorNode) {
        const text = selection.anchorNode.textContent || ''
        const offset = selection.anchorOffset

        // Check for markdown patterns at the beginning of line
        if (offset <= 3) {
          const line = text.substring(0, offset)

          // no `#` shortcut: the post's title is its only h1
          if (line === '##') {
            e.preventDefault()
            selection.anchorNode.textContent = text.substring(2)
            execCommand('formatBlock', 'h2')
          } else if (line === '###') {
            e.preventDefault()
            selection.anchorNode.textContent = text.substring(3)
            execCommand('formatBlock', 'h3')
          } else if (line === '-' || line === '*') {
            e.preventDefault()
            selection.anchorNode.textContent = text.substring(1)
            execCommand('insertUnorderedList')
          } else if (line === '1.') {
            e.preventDefault()
            selection.anchorNode.textContent = text.substring(2)
            execCommand('insertOrderedList')
          } else if (line === '>') {
            e.preventDefault()
            selection.anchorNode.textContent = text.substring(1)
            execCommand('formatBlock', 'blockquote')
          }
        }
      }
    }
  }, [execCommand])

  const handleCompositionStart = () => {
    isComposing.current = true
  }

  const handleCompositionEnd = () => {
    isComposing.current = false
    handleInput()
  }

  return (
    <div className={cn('rounded-lg border border-input bg-background', className)} data-cy="wysiwyg-container">
      {/* Toolbar */}
      <div className="shrink-0 flex flex-wrap items-center gap-1 p-2 border-b border-border bg-muted/30" data-cy="wysiwyg-toolbar">
        {TOOLBAR_GROUPS.map((group, groupIndex) => (
          <div key={groupIndex} className="flex items-center">
            {group.map((button) => (
              <Button
                key={button.command + (button.value || '')}
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 w-8 p-0"
                onClick={() => execCommand(button.command, button.value)}
                title={t(button.label)}
                data-cy={`wysiwyg-${button.command}${button.value ? `-${button.value}` : ''}`}
              >
                {button.icon}
              </Button>
            ))}
            {groupIndex < TOOLBAR_GROUPS.length - 1 && (
              <div className="w-px h-6 bg-border mx-1" />
            )}
          </div>
        ))}

        {/* Preview Toggle */}
        <div className="ml-auto">
          <Button
            type="button"
            variant={isPreview ? 'default' : 'ghost'}
            size="sm"
            className="h-8"
            onClick={() => setIsPreview(!isPreview)}
            data-cy="wysiwyg-preview-toggle"
          >
            {isPreview ? (
              <>
                <EyeOff className="h-4 w-4 mr-1" />
                {t('edit')}
              </>
            ) : (
              <>
                <Eye className="h-4 w-4 mr-1" />
                {t('preview')}
              </>
            )}
          </Button>
        </div>
      </div>

      {/* Editor / Preview */}
      {isPreview ? (
        <div
          className="flex-1 min-h-0 prose prose-sm max-w-none p-4 overflow-auto"
          style={{ minHeight }}
          dangerouslySetInnerHTML={{ __html: sanitizePostHtml(value || `<p class="text-muted-foreground">${t('nothingToPreview')}</p>`) }}
          data-cy="wysiwyg-preview"
        />
      ) : (
        <div className="flex-1 min-h-0 relative" data-cy="wysiwyg-editor-wrapper">
          <div
            ref={editorRef}
            contentEditable
            className={cn(
              'h-full prose prose-sm max-w-none p-4 outline-none overflow-auto',
              'focus:ring-0 focus:outline-none',
              '[&_h1]:text-2xl [&_h1]:font-bold [&_h1]:mb-4',
              '[&_h2]:text-xl [&_h2]:font-bold [&_h2]:mb-3',
              '[&_h3]:text-lg [&_h3]:font-bold [&_h3]:mb-2',
              '[&_p]:mb-4 [&_p]:last:mb-0',
              '[&_ul]:list-disc [&_ul]:pl-5 [&_ul]:mb-4',
              '[&_ol]:list-decimal [&_ol]:pl-5 [&_ol]:mb-4',
              '[&_li]:mb-1',
              '[&_blockquote]:border-l-4 [&_blockquote]:border-primary [&_blockquote]:pl-4 [&_blockquote]:italic [&_blockquote]:text-muted-foreground [&_blockquote]:mb-4',
              '[&_pre]:bg-muted [&_pre]:p-3 [&_pre]:rounded [&_pre]:mb-4 [&_pre]:overflow-x-auto',
              '[&_code]:bg-muted [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-sm [&_code]:font-mono',
              '[&_a]:text-primary [&_a]:underline',
              '[&_img]:max-w-full [&_img]:h-auto [&_img]:rounded [&_img]:my-4',
              '[&_hr]:my-6 [&_hr]:border-border'
            )}
            style={{ minHeight }}
            onInput={handleInput}
            onPaste={handlePaste}
            onDrop={handleDrop}
            onKeyDown={handleKeyDown}
            onFocus={() => setIsFocused(true)}
            onBlur={() => setIsFocused(false)}
            onCompositionStart={handleCompositionStart}
            onCompositionEnd={handleCompositionEnd}
            data-placeholder={placeholder}
            data-cy="wysiwyg-content"
          />

          {/* Placeholder */}
          {!value && !isFocused && (
            <div
              className="absolute top-4 left-4 text-muted-foreground pointer-events-none"
              aria-hidden="true"
              data-cy="wysiwyg-placeholder"
            >
              {placeholder}
            </div>
          )}
        </div>
      )}

      {/* Status Bar */}
      <div className="shrink-0 flex items-center justify-between px-4 py-2 border-t border-border bg-muted/30 text-xs text-muted-foreground" data-cy="wysiwyg-statusbar">
        <span data-cy="wysiwyg-shortcuts">
          {t('shortcuts')}
        </span>
        <span data-cy="wysiwyg-wordcount">
          {t('words', { count: value.replace(/<[^>]*>/g, '').split(/\s+/).filter(Boolean).length })}
        </span>
      </div>
    </div>
  )
}

export default WysiwygEditor
