import { existsSync, cpSync, mkdirSync } from 'fs'
import { join, dirname } from 'path'
import chalk from '../../utils/colors.js'
import { strictlyInside } from '../installer.js'
import { packageText } from '../../utils/shown-path.js'
import type { PostinstallContext } from '../../types/nextspark-package.js'

interface TemplateConfig {
  from: string
  to: string
  condition?: 'exists' | '!exists' | 'always' | 'prompt'
  description?: string
}

/** The `from` and `to` of a template, resolved; throws when one leaves its folder or a variable is unresolved. */
function resolveTemplate(template: TemplateConfig, sourcePath: string, context: PostinstallContext): { from: string; to: string } {
  // A template reads from inside the package and writes inside the project, never anywhere else
  const from = typeof template.from === 'string' ? strictlyInside(sourcePath, template.from) : null
  const resolvedTo = typeof template.to === 'string' && !isAbsoluteSpec(template.to) ? resolveVariables(template.to, context) : null
  const to = resolvedTo === null ? null : strictlyInside(context.projectRoot, resolvedTo)
  if (!from || !to) {
    throw new Error(`Refusing template ${JSON.stringify({ from: template.from, to: template.to })}: "from" must be inside the package and "to" inside the project (no absolute paths or "..").`)
  }
  return { from, to }
}

/** Throws for the first template processTemplates would refuse, writing nothing: add:plugin runs it before it copies the plugin (#669). */
export function checkTemplates(templates: TemplateConfig[], sourcePath: string, context: PostinstallContext): void {
  for (const template of templates) resolveTemplate(template, sourcePath, context)
}

export async function processTemplates(
  templates: TemplateConfig[],
  sourcePath: string,
  context: PostinstallContext
): Promise<void> {
  for (const template of templates) {
    const { from, to } = resolveTemplate(template, sourcePath, context)

    if (!existsSync(from)) {
      console.log(chalk.yellow(`  Warning: Template source not found: ${packageText(template.from)}`))
      continue
    }

    const targetExists = existsSync(to)
    const condition = template.condition || '!exists'
    const desc = packageText(template.description || template.to)

    switch (condition) {
      case '!exists':
        if (targetExists) {
          console.log(chalk.gray(`  Skipping ${desc} (already exists)`))
          continue
        }
        break

      case 'exists':
        if (!targetExists) {
          console.log(chalk.gray(`  Skipping ${desc} (target doesn't exist)`))
          continue
        }
        break

      case 'prompt':
        if (targetExists) {
          // For now, skip if exists when prompting not implemented
          console.log(chalk.gray(`  Skipping ${desc} (already exists, use --force to overwrite)`))
          continue
        }
        break

      case 'always':
        break
    }

    const parentDir = dirname(to)
    if (!existsSync(parentDir)) {
      mkdirSync(parentDir, { recursive: true })
    }

    console.log(chalk.gray(`  Copying ${desc}...`))
    cpSync(from, to, { recursive: true })
  }
}

/** An absolute `to` as the package wrote it (before ${projectRoot} and the other variables are filled in). */
function isAbsoluteSpec(path: string): boolean {
  return path.startsWith('/') || path.startsWith('\\') || /^[A-Za-z]:/.test(path)
}

function resolveVariables(path: string, context: PostinstallContext): string {
  let resolved = path

  resolved = resolved.replace(/\$\{projectRoot\}/g, context.projectRoot)
  resolved = resolved.replace(/\$\{timestamp\}/g, context.timestamp.toString())
  resolved = resolved.replace(/\$\{coreVersion\}/g, context.coreVersion)

  if (context.pluginName) {
    resolved = resolved.replace(/\$\{pluginName\}/g, context.pluginName)
  }
  if (context.themeName) {
    resolved = resolved.replace(/\$\{themeName\}/g, context.themeName)
  }

  const unresolvedMatch = resolved.match(/\$\{([^}]+)\}/)
  if (unresolvedMatch) {
    throw new Error(`Unresolved template variable: ${unresolvedMatch[0]}`)
  }

  if (!resolved.startsWith('/')) {
    resolved = join(context.projectRoot, resolved)
  }

  return resolved
}
