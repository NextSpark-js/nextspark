/** `setup:ai` and `sync:ai` installed the retired `@nextsparkjs/ai-workflow`: they only say what replaced it. */
export function retiredAICommand(command: 'setup:ai' | 'sync:ai'): void {
  console.error(`\`nextspark ${command}\` is retired, and so is @nextsparkjs/ai-workflow: nothing was changed.`)
  console.error('NextSpark now gives AI agents an AGENTS.md and a set of skills. Install or update the skills with: pnpm nextspark skills sync')
  console.error('To remove the old files from .claude/: https://github.com/NextSpark-js/nextspark/blob/main/packages/core/docs/16-ai-agents/01-working-with-ai-agents.md')
  process.exitCode = 1
}
