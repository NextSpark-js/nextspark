/**
 * The skills NextSpark gives to AI agents: one source, `agent-skills/` of this package, copied into a project as
 * `.agents/skills/<name>/` (Codex, Cursor, Gemini and others) and `.claude/skills/<name>/` (Claude Code reads only that one).
 */
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

// src/utils/ in the tests, dist/ in the package: the folder is beside whichever package.json is above
const SOURCE = ['../agent-skills', '../../agent-skills'].map((path) => fileURLToPath(new URL(path, import.meta.url))).find(existsSync) ?? ''
export const SKILL_TARGETS = ['.agents/skills', '.claude/skills'] as const
/** In the frontmatter of every skill of ours. With our prefix in the name, it tells it from a skill the project wrote or copied from one. */
const PREFIX = 'nextspark-'
const OWNER = 'source: "@nextsparkjs/cli"'

export interface AgentSkill {
  name: string
  description: string
  content: string
}

export interface SkillsSyncResult {
  added: string[]
  updated: string[]
  removed: string[]
  /** What the project has under a name of ours: left alone. */
  kept: string[]
}

function folders(dir: string): string[] {
  if (!existsSync(dir)) return []
  return readdirSync(dir).filter((name) => existsSync(join(dir, name, 'SKILL.md'))).sort()
}

function files(dir: string): string[] {
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)))
    .sort()
}

/** Text compared by lines: git may check the copies out with CRLF. */
const text = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n')

function sameFolder(a: string, b: string): boolean {
  const names = files(a)
  return names.join('\n') === files(b).join('\n') && names.every((name) => text(join(a, name)) === text(join(b, name)))
}

const frontmatter = (dir: string) => text(join(dir, 'SKILL.md')).match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
const isOurs = (dir: string) => frontmatter(dir).split('\n').some((line) => line.trim() === OWNER)

export function listSkills(): AgentSkill[] {
  return folders(SOURCE).map((name) => {
    const dir = join(SOURCE, name)
    const description = frontmatter(dir).match(/^description:\s*(.+)$/m)?.[1].trim() ?? ''
    return {
      name,
      description: description.startsWith('"') ? JSON.parse(description) : description,
      content: text(join(dir, 'SKILL.md')).replace(/^---\n[\s\S]*?\n---\n+/, ''),
    }
  })
}

/** Nothing there, or an empty folder. */
function isFree(path: string): boolean {
  const found = lstatSync(path, { throwIfNoEntry: false })
  return !found || (found.isDirectory() && readdirSync(path).length === 0)
}

/** What each copy needs to match this CLI. Nothing is written. */
function plan(root: string) {
  const catalog = folders(SOURCE)
  return SKILL_TARGETS.flatMap((target) => {
    const base = join(root, target)
    const present = folders(base)
    return [
      ...catalog.map((name) => {
        const [from, to] = [join(SOURCE, name), join(base, name)]
        const action = isFree(to) ? 'added' : !present.includes(name) || !isOurs(to) ? 'kept' : sameFolder(from, to) ? null : 'updated'
        return { action, name, path: `${target}/${name}`, from, to } as const
      }),
      ...present.filter((name) => name.startsWith(PREFIX) && !catalog.includes(name) && isOurs(join(base, name)))
        .map((name) => ({ action: 'removed', name, path: `${target}/${name}`, from: '', to: join(base, name) }) as const),
    ]
  })
}

/** Makes the copies of a project match this CLI. A skill of the project is never written nor removed. */
export function syncSkills(root: string): SkillsSyncResult {
  if (!SOURCE) throw new Error('This installation of @nextsparkjs/cli has no agent-skills folder; install it again.')
  const result: SkillsSyncResult = { added: [], updated: [], removed: [], kept: [] }
  for (const { action, path, from, to } of plan(root)) {
    if (!action) continue
    result[action].push(path)
    if (action === 'kept') continue
    // Copied beside it first: when the folder cannot be written, the skill that was there is still whole
    const copy = `${to}.new`
    if (action !== 'removed') {
      mkdirSync(copy, { recursive: true })
      cpSync(from, copy, { recursive: true })
    }
    rmSync(to, { recursive: true, force: true })
    if (action !== 'removed') renameSync(copy, to)
  }
  return result
}

/** The copies that do not match this CLI, or null in a project that does not use the skills. */
export function outdatedSkills(root: string): string[] | null {
  if (!SKILL_TARGETS.some((target) => folders(join(root, target)).some((name) => isOurs(join(root, target, name))))) return null
  return plan(root).filter(({ action }) => action && action !== 'kept').map(({ path }) => path)
}

/** The web project of the current directory: itself, or `web/` at the root of a web + mobile project. */
export function skillsProjectRoot(cwd: string): string | null {
  return [cwd, join(cwd, 'web')].find((dir) => existsSync(join(dir, 'nextspark.config.ts'))) ?? null
}
