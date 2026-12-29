import type { HealthCheckResult } from '../index.js'
import { outdatedSkills } from '../../utils/agent-skills.js'

/** The NextSpark skills in .agents/skills and .claude/skills are the ones of the installed CLI, and equal to each other. */
export function checkAgentSkills(root: string = process.cwd()): HealthCheckResult {
  const name = 'Agent skills'
  const outdated = outdatedSkills(root)
  if (!outdated) return { name, status: 'pass', message: 'Not installed (pnpm nextspark skills sync adds them)' }
  if (outdated.length === 0) return { name, status: 'pass', message: 'Up to date in .agents/skills and .claude/skills' }
  const shown = outdated.slice(0, 3).join(', ') + (outdated.length > 3 ? ` (+${outdated.length - 3} more)` : '')
  return {
    name,
    status: 'warn',
    code: 'NS_AGENT_SKILLS_OUTDATED',
    message: `NS_AGENT_SKILLS_OUTDATED: NextSpark skills differ from the ones of the installed CLI (${shown})`,
    fix: 'Run pnpm nextspark skills sync',
  }
}
