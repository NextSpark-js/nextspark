/**
 * Content the editor saved starts with a block tag (after any whitespace), and that is what makes it HTML. Markdown that
 * only mentions a tag (`<header>` in inline code, a `<p>` in a sentence) is markdown. Content whose first line is bare
 * text (`Intro<h2>Title</h2>`, what Chrome's editor saves) is markdown too, and the renderer lets its raw HTML through.
 * No imports, so a test can load it as it is.
 */
export const isHtmlContent = (content: string) => /^\s*<(p|h[1-6]|div|ul|ol|blockquote|pre|figure|table|section|article|hr)[\s>/]/i.test(content)
