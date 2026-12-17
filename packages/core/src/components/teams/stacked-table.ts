/**
 * Classes that turn a table into stacked rows below 640 px, with CSS alone: the same markup, no JS and no second copy of
 * the cells. Changing `display` drops a table's semantics in some screen readers, so the elements that use these carry
 * explicit `role`s (`STACKED_ROLES`), and the head row stays in the accessibility tree (`sr-only`).
 * A cell that needs its caption on the phone has `data-label` and `STACKED.labelled`.
 */
export const STACKED = {
  table: 'max-sm:block',
  head: 'max-sm:sr-only',
  body: 'max-sm:block',
  row: 'max-sm:flex max-sm:flex-wrap max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-1 max-sm:px-3 max-sm:py-3',
  cell: 'max-sm:block max-sm:p-0',
  first: 'max-sm:w-full max-sm:min-w-0',
  last: 'max-sm:ml-auto',
  labelled: 'max-sm:before:mr-1 max-sm:before:text-muted-foreground max-sm:before:content-[attr(data-label)]',
} as const

export const STACKED_ROLES = {
  table: { role: 'table' },
  head: { role: 'rowgroup' },
  body: { role: 'rowgroup' },
  row: { role: 'row' },
  cell: { role: 'cell' },
  header: { role: 'columnheader' },
} as const
