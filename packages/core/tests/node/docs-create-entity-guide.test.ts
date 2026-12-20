/**
 * #647: the guides that create an entity (the quick start in the docs, and the /how-to:create-entity tutorial that
 * mirrors it) are followed literally on a new starter project. The steps that failed there stay out of them: a
 * registry file the project does not have, tables and column types the database does not have, Supabase's `auth`
 * schema, a table without `"teamId"`, and permissions without `list`.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')
const GUIDES = [
  'packages/core/docs/04-entities/02-quick-start.md',
  '.claude/commands/how-to/create-entity.md',
  'packages/core/docs/02-getting-started/04-first-project.md', // #661
]

// the same files a project ships: the tasks migration is the reference the guides copy from
const TASKS_MIGRATION = fs.readFileSync(path.join(REPO_ROOT, 'packages/core/templates/projects/starter/entities/tasks/migrations/001_tasks_table.sql'), 'utf8')

// #661: the first project guide follows the root-first layout; these were its stale steps
const firstProject = fs.readFileSync(path.join(REPO_ROOT, 'packages/core/docs/02-getting-started/04-first-project.md'), 'utf8')
test('the first project guide uses the root-first layout and the real commands', () => {
  assert.doesNotMatch(firstProject, /core\/migrations|pnpm registry:build|REFERENCES "user"|\buser_id UUID|UUID REFERENCES/i)
  assert.match(firstProject, /entities\/projects\/migrations\/001_projects_table\.sql/)
  assert.match(firstProject, /pnpm db:migrate/)
  assert.match(firstProject, /pnpm db:seed/)
})

for (const guide of GUIDES) {
  const text = fs.readFileSync(path.join(REPO_ROOT, guide), 'utf8')
  // the code the reader copies: a sentence may say what does not exist
  const code = [...text.matchAll(/```[a-z]*\n([\s\S]*?)\n```/g)].map(match => match[1]).join('\n')

  test(`${guide} does not send the reader to files, tables or functions a new project lacks`, () => {
    assert.doesNotMatch(code, /entities\/index\.ts/, 'a project has no entities/index.ts: the registry is generated')
    assert.doesNotMatch(code, /auth\.uid\(\)/, 'there is no auth schema: policies use public.get_user_team_ids()')
    assert.doesNotMatch(code, /REFERENCES "user"|REFERENCES public\."user"|FROM "user"|FROM "team"\b/, 'the tables are users and teams')
    assert.doesNotMatch(code, /"(user|team)Id" UUID|"teamId" UUID|"id" UUID PRIMARY KEY/, 'ids are TEXT')
    assert.doesNotMatch(text, /templates\/dashboard\/\(main\)\/products\/(create\/)?page\.tsx'?$/m, 'the pages of an entity are generated')
    assert.doesNotMatch(code, /api\/v1\/entities\//, 'the API of an entity is /api/v1/<slug>')
  })

  test(`${guide} gives the table its team, its trigger and the team policy of the starter`, () => {
    assert.match(code, /"teamId"\s+TEXT NOT NULL REFERENCES public\."teams"\(id\)/)
    assert.match(code, /"userId"\s+TEXT NOT NULL REFERENCES public\."users"\(id\)/)
    assert.match(code, /public\.get_user_team_ids\(\)/)
    assert.match(code, /public\.set_updated_at\(\)/)
    // what the guides use exists in the tasks migration they copy from
    for (const name of ['public."users"(id)', 'public."teams"(id)', 'public.get_user_team_ids()', 'public.set_updated_at()', 'public.is_superadmin()']) {
      assert.ok(TASKS_MIGRATION.includes(name), `${name} is in the starter's tasks migration`)
    }
  })

  test(`${guide} names a migration that inserts rows as sample data, which db:migrate skips`, () => {
    // a block names its file in its first line (`-- name.sql`) or in the heading above it (**`entities/x/migrations/name.sql`**)
    const named = [...text.matchAll(/```sql\n-- (\S+\.sql)\n([\s\S]*?)\n```/g), ...text.matchAll(/\*\*`(\S+\.sql)`\*\*\n\n```sql\n([\s\S]*?)\n```/g)]
    assert.ok(named.length > 0, 'the guide names the migrations it creates')
    for (const match of named) {
      if (/INSERT INTO/i.test(match[2])) assert.match(match[1], /sample_data/, `${match[1]} inserts rows: without sample_data in its name db:migrate runs it in production`)
    }
  })

  test(`${guide} gives the entity its permissions, with list`, () => {
    assert.match(code, /\{ action: 'list', roles: \[/)
    assert.match(text, /permissions\.config\.ts/)
  })
}
