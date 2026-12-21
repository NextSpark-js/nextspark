import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type OnboardingFileState = 'created' | 'preserved'
export interface AiOnboardingResult {
  agents: OnboardingFileState
  claude: OnboardingFileState
}

const NOT_INSTALLED = 'The legacy Claude workflow pack is optional: install it explicitly with `pnpm nextspark setup:ai`; it is not installed by project creation.'
const INSTALLED = 'The legacy Claude workflow pack was installed with this project, in `.claude/`; `pnpm nextspark setup:ai` installs it again.'

/** The release tag of this CLI, whose version the wizard pins @nextsparkjs/core to: the tutorial then matches the installed core. */
function tutorialRef(): string {
  const version = process.env.NEXTSPARK_CLI_VERSION?.trim()
  return version && /^[0-9A-Za-z.+-]+$/.test(version) ? `v${version}` : 'main'
}

const agents = (ref: string) => `# NextSpark project guidance

Use the project-local CLI so guidance matches this project: \`pnpm nextspark skills list\` and \`pnpm nextspark skills get <name>\`.

- Blocks: \`pnpm nextspark skills get nextspark-blocks\`
- Auth and permissions: \`pnpm nextspark skills get nextspark-auth\`
- CLI, registries, and diagnostics: \`pnpm nextspark skills get nextspark-cli\`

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

${NOT_INSTALLED}
`

const CLAUDE = `@AGENTS.md

# Claude Code

The line above imports this project’s NextSpark guidance from AGENTS.md. Load an optional versioned guide with \`pnpm nextspark skills get <name>\`.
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

/** The wizard installed the legacy pack after writing AGENTS.md: the note there says so, when the file is the one the wizard wrote. */
export function noteLegacyPackInstalled(projectRoot: string): void {
  const file = join(projectRoot, 'AGENTS.md')
  if (!existsSync(file)) return
  const text = readFileSync(file, 'utf8')
  if (text.includes(NOT_INSTALLED)) writeFileSync(file, text.replace(NOT_INSTALLED, INSTALLED), 'utf8')
}
