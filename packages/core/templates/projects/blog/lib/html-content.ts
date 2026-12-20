/**
 * Is this post body the editor's HTML (used as it is) or markdown (rendered)? No imports, so a test can load it as it is.
 *
 * 1. Content that starts with a block tag (after whitespace) is HTML. Markdown that only mentions a tag (`<header>` in
 *    inline code, a `<p>` in a sentence) is markdown.
 * 2. Chrome's editor can save a first line as bare text (`Intro<h2>Title</h2><div>Body</div>`), and everything the
 *    editor saves is ONE line. So trimmed content with no line break that has a heading, paragraph or rule tag outside
 *    backticks is the editor's HTML too. Reading it as markdown instead would change the text of the post (`__init__` in
 *    a code sample turns bold, `2026. A year` turns into a list, a leading `#` into a heading).
 *
 * Known limits: HTML pasted with line breaks and a bare first line is not recognised, and goes through markdown with
 * `allowHtml` (its tags stay, its text is read as markdown). One-line markdown with a raw `<h2>`, `<p>` or `<hr>`
 * counts as HTML, as it did before #725.
 */
export const isHtmlContent = (content: string) =>
  /^\s*<(p|h[1-6]|div|ul|ol|blockquote|pre|figure|table|section|article|hr)[\s>/]/i.test(content) ||
  (!content.trim().includes('\n') && /<(?:h[1-6r]|p)[\s>/]/i.test(content.replace(/`[^`]*`/g, '')))
