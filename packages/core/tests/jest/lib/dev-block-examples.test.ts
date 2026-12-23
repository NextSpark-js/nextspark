/**
 * The examples of a block are props the block accepts. DevTools (/devtools/blocks/<slug>) renders the component with
 * them as they are, so an example with a prop of another name leaves the preview empty or takes it down.
 */
import fs from 'node:fs'
import path from 'node:path'

const REPO = path.resolve(__dirname, '../../../../..')
const blocks = ['apps/dev/blocks', 'packages/core/templates/features/blog/blocks'].flatMap(root =>
  fs.readdirSync(path.join(REPO, root)).map(name => `${root}/${name}`).filter(block => fs.existsSync(path.join(REPO, block, 'examples.ts')))
)

test.each(blocks)('%s: its examples match its schema, with no prop the schema does not have', block => {
  const { schema } = require(path.join(REPO, block, 'schema.ts'))
  const { examples } = require(path.join(REPO, block, 'examples.ts'))
  expect(examples.length).toBeGreaterThan(0)
  for (const example of examples) {
    const result = schema.strict().safeParse(example.props)
    expect({ example: example.name, issues: result.error?.issues ?? [] }).toEqual({ example: example.name, issues: [] })
  }
})
