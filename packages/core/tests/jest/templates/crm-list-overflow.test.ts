/**
 * #592: the crm lists fit a 375 px screen. A table wider than the screen scrolls inside its own container (a wrapper with
 * `overflow-hidden` cut it instead), and an activity card in a flex row can shrink below its content (`min-w-0`), so a
 * long title does not widen the page. The measured widths (a production build at 375 px) are in the release report.
 */
import { readFileSync } from 'node:fs'
import path from 'node:path'

const SHARED = path.join(__dirname, '../../../templates/projects/crm/templates')
const read = (file: string) => readFileSync(path.join(SHARED, file), 'utf8')

describe('crm lists at a phone width', () => {
  test('the data table scrolls sideways inside its own box', () => {
    const table = read('shared/CRMDataTable.tsx')
    expect(table).toMatch(/border rounded-xl overflow-x-auto/)
    expect(table).not.toMatch(/border rounded-xl overflow-hidden transition-opacity/)
  })

  test('an activity card can shrink inside the timeline row', () => {
    expect(read('dashboard/(main)/activities/components/ActivityCard.tsx')).toMatch(/'flex-1 min-w-0 rounded-xl border/)
  })

  // #604
  test('the metric cards of the opportunities list stack their icon over the value on a phone', () => {
    const page = read('dashboard/(main)/opportunities/page.tsx')
    expect(page.match(/flex flex-col items-start gap-2 sm:flex-row/g)).toHaveLength(4)
    expect(page.match(/<div className="min-w-0">\s*<p className="text-2xl/g)).toHaveLength(4)
  })

  test('the header of the activities list wraps its actions under the title on a phone', () => {
    expect(read('dashboard/(main)/activities/page.tsx')).toMatch(/flex flex-wrap items-start justify-between gap-3/)
  })
})
