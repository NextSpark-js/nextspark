import { listSkills, skillsProjectRoot, syncSkills } from '../utils/agent-skills.js'

export interface SkillsListOptions {
  json?: boolean
}

export interface SkillsGetOptions {
  json?: boolean
}

export function skillsListCommand(version: string, options: SkillsListOptions): void {
  const skills = listSkills().map(({ name, description }) => ({ name, description }))
  if (options.json) {
    console.log(JSON.stringify({ version, skills }))
    return
  }

  console.log(`NextSpark skills (${version})`)
  // Columns of spaces: a tab is a control character the output guard escapes (#648)
  const width = Math.max(...skills.map((skill) => skill.name.length))
  for (const skill of skills) console.log(`${skill.name.padEnd(width)}  ${skill.description}`)
}

export function skillsGetCommand(version: string, name: string, options: SkillsGetOptions): void {
  const skill = listSkills().find((candidate) => candidate.name === name)
  if (!skill) {
    console.error(`Unknown NextSpark skill: ${JSON.stringify(name)}. Run \`nextspark skills list\` for available skills.`)
    process.exitCode = 1
    return
  }

  if (options.json) {
    console.log(JSON.stringify({ version, ...skill }))
    return
  }
  for (const line of skill.content.split('\n')) console.log(line)
}

export function skillsSyncCommand(): void {
  const root = skillsProjectRoot(process.cwd())
  if (!root) {
    console.error('No nextspark.config.ts here or in web/. Run `nextspark skills sync` from the root of the project.')
    process.exitCode = 1
    return
  }

  const { added, updated, removed, kept } = syncSkills(root)
  for (const [word, paths] of [['Added', added], ['Updated', updated], ['Removed', removed]] as const) {
    for (const path of paths) console.log(`${word} ${path}`)
  }
  for (const path of kept) console.warn(`Kept ${path}: what is there is the project's, under a name of NextSpark's. Move it to get our skill.`)
  if (added.length + updated.length + removed.length === 0) console.log('The NextSpark skills are up to date.')
}
