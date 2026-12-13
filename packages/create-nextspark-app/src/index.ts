#!/usr/bin/env node
import chalk from 'chalk'
import { readFileSync } from 'fs'
import { createProject } from './create.js'
import { Command, Option } from 'commander'
import { LOCALES, checkLocales } from './utils/locales.js'
import { TEAM_MODES, BILLING_MODELS, PROJECT_TYPES, checkChoices } from './utils/choices.js'
import { getProjectOptions } from './utils/prompts.js'

// Read version from package.json dynamically
const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))

const program = new Command()

program
  .name('create-nextspark-app')
  .description('Create a new NextSpark SaaS project')
  .version(pkg.version)
  .argument('[project-name]', 'Name of the project')
  .option('--teams <mode>', `Team mode (${TEAM_MODES.join(', ')}); asked in the prompts when absent; the default is the template's own: blog single-user, crm single-tenant, else multi-tenant)`)
  .option('--billing <model>', `Billing model (${BILLING_MODELS.join(', ')}); anything but free turns the billing routes on and is experimental; asked in the prompts when absent (default with --yes: free)`)
  .addOption(new Option('--preset <preset>').hideHelp())
  .option('--type <type>', `Project type (${PROJECT_TYPES.join(', ')}; default: web)`)
  .option('--name <name>', 'Project name (non-interactive mode)')
  .option('--slug <slug>', 'Project slug (non-interactive mode)')
  .option('--description <desc>', 'Project description (non-interactive mode)')
  .option('--theme <theme>', 'Theme to use (starter, blog, crm, productivity); blog, crm and productivity are experimental and not offered in the prompts')
  .option('--plugins <plugins>', 'Experimental: plugins to install (comma-separated); not offered in the prompts')
  .option('--locales <list>', `Languages of the project, comma-separated (${LOCALES.join(', ')}); asked in the prompts when absent (default with --yes: en)`)
  .option('--default-locale <locale>', 'Default language, one of --locales (default: en when selected, else the first)')
  .option('--no-git', 'Do not initialize a git repository or make a first commit')
  .option('-y, --yes', 'Take the default of every question without a flag: nothing is asked', false)
  .action(async (projectName: string | undefined, options: { teams?: string; billing?: string; preset?: string; type?: string; name?: string; slug?: string; description?: string; theme?: string; plugins?: string; locales?: string; defaultLocale?: string; yes: boolean; git: boolean }) => {
    console.log()
    console.log(chalk.bold.cyan('  NextSpark'))
    console.log(chalk.dim('  Create a new SaaS project'))
    console.log()

    try {
      // Before the install, which takes minutes: a typo should not cost one
      checkLocales(options.locales, options.defaultLocale)
      checkChoices(options)
      const projectOptions = await getProjectOptions(projectName, options.yes)

      await createProject({
        ...projectOptions,
        teams: options.teams,
        billing: options.billing,
        type: options.type,
        name: options.name,
        slug: options.slug,
        description: options.description,
        theme: options.theme,
        plugins: options.plugins,
        locales: options.locales,
        defaultLocale: options.defaultLocale,
        yes: options.yes,
        git: options.git,
      })
    } catch (error) {
      if (error instanceof Error) {
        if (error.message === 'PROMPT_CANCELLED') {
          console.log(chalk.yellow('\n  Setup cancelled.\n'))
          process.exit(0)
        }
        console.error(chalk.red(`  Error: ${error.message}`))
      } else {
        console.error(chalk.red('  An unexpected error occurred'))
      }
      process.exit(1)
    }
  })

program.parse()
