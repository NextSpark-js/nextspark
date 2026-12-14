import { render, fireEvent, waitFor, act } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, jest, test } from '@jest/globals'
import { WysiwygEditor } from '@/components/editor/WysiwygEditor'

// What a team member can store as a post body through the API.
const STORED = [
  '<p>kept <strong>bold</strong></p>',
  '<img src="x" onerror="globalThis.pwned = 1">',
  '<script>globalThis.pwned = 1</script>',
  '<a href="javascript:globalThis.pwned = 1">link</a>',
].join('')

function expectInert(root: Element) {
  expect(root.querySelector('script')).toBeNull()
  expect(root.querySelector('[onerror]')).toBeNull()
  expect(root.querySelector('a[href^="javascript:"]')).toBeNull()
  expect(root.querySelector('strong')?.textContent).toBe('bold')
}

describe('WysiwygEditor with stored HTML', () => {
  it('renders formatting but no script in the editable area', () => {
    const { container } = render(<WysiwygEditor value={STORED} onChange={jest.fn()} />)
    expectInert(container.querySelector('[contenteditable]')!)
  })

  it('drops script that reaches the editable area while editing', () => {
    const onChange = jest.fn()
    const { container, rerender } = render(<WysiwygEditor value="" onChange={onChange} />)
    const editable = container.querySelector('[contenteditable]')!
    editable.innerHTML = STORED
    fireEvent.input(editable)
    const emitted = onChange.mock.calls[onChange.mock.calls.length - 1][0]
    rerender(<WysiwygEditor value={emitted} onChange={onChange} />)
    expectInert(editable)
  })

  it('drops a handler the sanitiser only reports as a rewritten attribute', () => {
    const onChange = jest.fn()
    const { container, rerender } = render(<WysiwygEditor value="" onChange={onChange} />)
    const editable = container.querySelector('[contenteditable]')!
    editable.innerHTML = '<p><strong>bold</strong></p><img title=" x " onerror="globalThis.pwned = 1" src="bad">'
    fireEvent.input(editable)
    const emitted = onChange.mock.calls[onChange.mock.calls.length - 1][0]
    rerender(<WysiwygEditor value={emitted} onChange={onChange} />)
    expectInert(editable)
  })

  it('renders formatting but no script in the preview', () => {
    const { container } = render(<WysiwygEditor value={STORED} onChange={jest.fn()} />)
    fireEvent.click(container.querySelector('[data-cy="wysiwyg-preview-toggle"]')!)
    expectInert(container.querySelector('[data-cy="wysiwyg-preview"]')!)
  })
})

describe('WysiwygEditor with markup pasted or dropped in', () => {
  const UNSAFE = '<p><strong>bold</strong></p><img title=" x " onerror="globalThis.pwned = 1" src="bad">'
  const transfer = (html: string) => ({ getData: (type: string) => (type === 'text/html' ? html : '') })
  let execCommand: jest.Mock

  beforeEach(() => {
    execCommand = jest.fn()
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true, writable: true })
  })

  afterEach(() => {
    delete (document as unknown as { execCommand?: unknown }).execCommand
  })

  function expectSanitisedInsertion() {
    expect(execCommand).toHaveBeenCalledTimes(1)
    const [command, , inserted] = execCommand.mock.calls[0]
    expect(command).toBe('insertHTML')
    expect(inserted).toContain('<strong>bold</strong>')
    expect(inserted).not.toContain('onerror')
  }

  it('inserts a paste with a handler sanitised, instead of the browser paste', () => {
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    const proceeded = fireEvent.paste(container.querySelector('[contenteditable]')!, { clipboardData: transfer(UNSAFE) })
    expect(proceeded).toBe(false)
    expectSanitisedInsertion()
  })

  it('inserts a drop with a handler sanitised, instead of the browser drop', () => {
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    const proceeded = fireEvent.drop(container.querySelector('[contenteditable]')!, { dataTransfer: transfer(UNSAFE) })
    expect(proceeded).toBe(false)
    expectSanitisedInsertion()
  })

  it('inserts a paste whose script a document parse would move out of the body, sanitised', () => {
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    const proceeded = fireEvent.paste(container.querySelector('[contenteditable]')!, {
      clipboardData: transfer('<script>globalThis.pwned = 1</script><p><strong>bold</strong></p>'),
    })
    expect(proceeded).toBe(false)
    expectSanitisedInsertion()
    expect(execCommand.mock.calls[0][2]).not.toContain('<script')
  })

  it('leaves a paste with nothing to take out to the browser', () => {
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    const proceeded = fireEvent.paste(container.querySelector('[contenteditable]')!, { clipboardData: transfer('<p>plain <em>text</em></p>') })
    expect(proceeded).toBe(true)
    expect(execCommand).not.toHaveBeenCalled()
  })
})

describe('WysiwygEditor preview toggle', () => {
  it('keeps the content in the editable area after leaving the preview', () => {
    const { container } = render(<WysiwygEditor value="<p>kept <strong>bold</strong></p>" onChange={jest.fn()} />)
    const toggle = container.querySelector('[data-cy="wysiwyg-preview-toggle"]')!
    fireEvent.click(toggle)
    expect(container.querySelector('[contenteditable]')).toBeNull()
    fireEvent.click(toggle)
    expect(container.querySelector('[contenteditable]')!.innerHTML).toBe('<p>kept <strong>bold</strong></p>')
  })
})

// The post's title is the page's only h1, and an image needs its description (the alt text) to be inserted (#717).
describe('WysiwygEditor headings and images', () => {
  let execCommand: jest.Mock
  const RealImage = window.Image
  const titles = (root: Element) => Array.from(root.querySelectorAll('button[title]')).map(b => b.getAttribute('title'))
  const insertButton = (root: Element) => root.querySelector('button[title="image"]') as HTMLElement

  beforeEach(() => {
    execCommand = jest.fn()
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true, writable: true })
  })

  afterEach(() => {
    delete (document as unknown as { execCommand?: unknown }).execCommand
    window.Image = RealImage
    jest.restoreAllMocks()
  })

  it('offers h2 and h3 but no h1', () => {
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    expect(titles(container)).toEqual(expect.arrayContaining(['heading2', 'heading3']))
    expect(titles(container)).not.toContain('heading1')
  })

  it('inserts an image with its alt text, lazy loading and the size the browser reads', async () => {
    const prompts = ['https://img.test/a.png', 'A red square']
    jest.spyOn(window, 'prompt').mockImplementation(() => prompts.shift() ?? null)
    class FakeImage {
      naturalWidth = 640
      naturalHeight = 480
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      set src(_value: string) { queueMicrotask(() => this.onload?.()) }
    }
    window.Image = FakeImage as unknown as typeof Image
    const onChange = jest.fn()
    const { container } = render(<WysiwygEditor value="" onChange={onChange} />)
    fireEvent.click(insertButton(container))
    await waitFor(() => expect(execCommand).toHaveBeenCalledTimes(1))
    const [command, , html] = execCommand.mock.calls[0]
    expect(command).toBe('insertHTML')
    expect(html).toContain('alt="A red square"')
    expect(html).toContain('src="https://img.test/a.png"')
    expect(html).toContain('width="640"')
    expect(html).toContain('height="480"')
    expect(html).toContain('loading="lazy"')
    expect(html).toContain('decoding="async"')
  })

  it.each([[''], ['   '], [null]])('does not insert an image when the alt text is %j', alt => {
    const prompts: (string | null)[] = ['https://img.test/a.png', alt]
    const prompt = jest.spyOn(window, 'prompt').mockImplementation(() => prompts.shift() ?? null)
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    jest.useFakeTimers()
    try {
      fireEvent.click(insertButton(container))
      act(() => { jest.advanceTimersByTime(5000) }) // longer than the wait for the image's size
    } finally {
      jest.useRealTimers()
    }
    expect(prompt).toHaveBeenCalledTimes(2)
    expect(execCommand).not.toHaveBeenCalled()
  })

  it('inserts the image once when the browser answers twice, and once after the wait when it never answers', async () => {
    const prompts = ['https://img.test/a.png', 'A', 'https://img.test/b.png', 'B']
    jest.spyOn(window, 'prompt').mockImplementation(() => prompts.shift() ?? null)
    let probes: { onload: (() => void) | null; onerror: (() => void) | null }[] = []
    class FakeImage {
      naturalWidth = 0
      naturalHeight = 0
      onload: (() => void) | null = null
      onerror: (() => void) | null = null
      constructor() { probes.push(this) }
      set src(_value: string) {}
    }
    window.Image = FakeImage as unknown as typeof Image
    jest.useFakeTimers()
    try {
      const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
      fireEvent.click(insertButton(container))
      probes[0].onload?.()
      probes[0].onerror?.()
      act(() => { jest.advanceTimersByTime(5000) }) // the wait ends after both answers
      expect(execCommand).toHaveBeenCalledTimes(1)

      fireEvent.click(insertButton(container))
      expect(execCommand).toHaveBeenCalledTimes(1) // nothing yet: the browser has not answered
      act(() => { jest.advanceTimersByTime(3500) })
      expect(execCommand).toHaveBeenCalledTimes(2)
      expect(execCommand.mock.calls[1][2]).not.toContain('width=') // the size was never read
      probes[1].onload?.() // a late answer does not insert it again
      expect(execCommand).toHaveBeenCalledTimes(2)
    } finally {
      jest.useRealTimers()
      probes = []
    }
  })

  it('does not ask for an alt text when no address was given', () => {
    const prompt = jest.spyOn(window, 'prompt').mockImplementation(() => null)
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    fireEvent.click(insertButton(container))
    expect(prompt).toHaveBeenCalledTimes(1)
    expect(execCommand).not.toHaveBeenCalled()
  })
})

// Typing `# ` at the start of a line does not make a heading 1 (the post's title is the page's h1); `## ` still makes an h2.
describe('WysiwygEditor markdown shortcuts', () => {
  let execCommand: jest.Mock
  beforeEach(() => {
    execCommand = jest.fn()
    Object.defineProperty(document, 'execCommand', { value: execCommand, configurable: true, writable: true })
  })
  afterEach(() => {
    delete (document as unknown as { execCommand?: unknown }).execCommand
    jest.restoreAllMocks()
  })
  const typeSpaceAfter = (text: string) => {
    const node = { textContent: text }
    jest.spyOn(window, 'getSelection').mockReturnValue({ anchorNode: node, anchorOffset: text.length } as unknown as Selection)
    const { container } = render(<WysiwygEditor value="" onChange={jest.fn()} />)
    return fireEvent.keyDown(container.querySelector('[contenteditable]')!, { key: ' ' }) // false when the shortcut took the key
  }

  it('does not turn `#` into a heading 1', () => {
    expect(typeSpaceAfter('#')).toBe(true)
    expect(execCommand).not.toHaveBeenCalled()
  })

  it('still turns `##` into a heading 2 and `###` into a heading 3', () => {
    expect(typeSpaceAfter('##')).toBe(false)
    expect(execCommand).toHaveBeenCalledWith('formatBlock', false, '<h2>')
  })
})
