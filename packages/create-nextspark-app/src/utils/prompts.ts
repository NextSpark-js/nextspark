import path from 'node:path'
import prompts from 'prompts'
import type { ProjectOptions } from '../create.js'

export const DEFAULT_PROJECT_NAME = 'my-nextspark-app'

export async function getProjectOptions(
  projectName: string | undefined,
  skipPrompts: boolean
): Promise<ProjectOptions> {
  // --yes asks nothing: without a name the project is called after the default, as the prompt would have
  if (skipPrompts && !projectName) projectName = DEFAULT_PROJECT_NAME
  if (skipPrompts && projectName) {
    return {
      projectName,
      projectPath: path.resolve(process.cwd(), projectName),
    }
  }

  // If no project name provided, prompt for it
  if (!projectName) {
    const response = await prompts(
      {
        type: 'text',
        name: 'projectName',
        message: 'What is your project named?',
        initial: DEFAULT_PROJECT_NAME,
        validate: (value: string) => {
          if (!value) return 'Project name is required'
          if (!/^[a-z0-9-]+$/.test(value)) {
            return 'Project name can only contain lowercase letters, numbers, and hyphens'
          }
          return true
        },
      },
      {
        onCancel: () => {
          throw new Error('PROMPT_CANCELLED')
        },
      }
    )

    projectName = response.projectName as string
  }

  return {
    projectName,
    projectPath: path.resolve(process.cwd(), projectName),
  }
}
