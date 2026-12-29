import { existsSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type OnboardingFileState = 'created' | 'preserved'
export interface AiOnboardingResult {
  agents: OnboardingFileState
  claude: OnboardingFileState
}

/** The release tag of this CLI, whose version the wizard pins @nextsparkjs/core to: the tutorial then matches the installed core. */
function tutorialRef(): string {
  const version = process.env.NEXTSPARK_CLI_VERSION?.trim()
  return version && /^[0-9A-Za-z.+-]+$/.test(version) ? `v${version}` : 'main'
}

const agents = (ref: string) => `# NextSpark project guidance

Before you change an area, read its skill in \`.agents/skills/<name>/SKILL.md\`: nextspark-entities, -database, -api, -auth, -permissions, -billing, -blocks, -design, -i18n, -scheduled-actions, -testing and -cli.

They match the installed version: \`pnpm nextspark skills sync\` updates them, here and in \`.claude/skills/\`, and replaces edits to them. Name your own skills without the \`nextspark-\` prefix.

## Add an entity

Follow the tutorial for this project's version, as raw markdown (the github.com page is HTML): https://raw.githubusercontent.com/NextSpark-js/nextspark/${ref}/packages/core/docs/02-getting-started/04-first-project.md

You write no route and no page: the API and the dashboard screens come from \`entities/<slug>/\`. \`access.shared: true\` lets every member of a team see all its records; \`false\` only the creator's.

## Where to edit

Edit \`entities/\`, \`config/\` (including \`permissions.config.ts\` and \`dev.config.ts\`), \`messages/\`, \`templates/\`, \`components/\`, \`styles/\`, \`public/\`, \`blocks/\`, \`lib/\`, \`emails/\`, \`migrations/\` and \`plugins/\` (the project's own code; the list may not be complete). Never edit \`src/app/\` or \`.nextspark/\` (generated, git-ignored) nor \`tests/cypress/fixtures/entities.json\` (generated: commit it).

## Check your work

- \`pnpm exec nextspark doctor\`: RLS and client-address warnings are expected in development.
- \`pnpm build:registries\` after changing entities or config when \`pnpm dev\` is not running.
- \`pnpm exec tsc --noEmit\`, \`pnpm lint\` and \`pnpm test\`.
- \`pnpm db:migrate\`, then \`pnpm db:seed\` (development users and sample data; passwords in \`config/dev.config.ts\`).
`

const CLAUDE = `@AGENTS.md

# Claude Code

The line above imports this project’s NextSpark guidance from AGENTS.md. The NextSpark skills are in \`.claude/skills/\`.
`

function writeIfAbsent(path: string, contents: string): OnboardingFileState {
  if (existsSync(path)) return 'preserved'
  writeFileSync(path, contents, 'utf8')
  return 'created'
}

/** Write small pointers only; never replace project-authored AI instruction files. */
export function writeAiOnboarding(projectRoot: string): AiOnboardingResult {
  const AGENTS = agents(tutorialRef())
  const bytes = Buffer.byteLength(AGENTS) + Buffer.byteLength(CLAUDE)
  if (bytes > 4096) throw new Error(`AI onboarding exceeds its 4096-byte budget (${bytes} bytes)`)
  return {
    agents: writeIfAbsent(join(projectRoot, 'AGENTS.md'), AGENTS),
    claude: writeIfAbsent(join(projectRoot, 'CLAUDE.md'), CLAUDE),
  }
}
