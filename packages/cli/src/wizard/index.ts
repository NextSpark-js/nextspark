/**
 * NextSpark Wizard Orchestrator
 *
 * Main wizard entry point that runs all prompts in sequence
 * and generates the project based on user responses.
 */

import chalk from '../utils/colors.js'
import ora from 'ora'
import { confirm } from '@inquirer/prompts'
import { execSync } from 'child_process'
import { existsSync, readdirSync, readFileSync } from 'fs'
import { basename, join, resolve } from 'path'

/**
 * Resolve the CLI's own version so @nextsparkjs/* installs can be pinned to the
 * exact matching version. Requesting an exact version bypasses the `latest`
 * dist-tag (and any stale pnpm packument cache pointing at an old `latest`),
 * which otherwise causes mismatched installs like mobile@<old> + core@<new>.
 */
function getCliVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf-8'))
    return pkg.version || 'latest'
  } catch {
    return 'latest'
  }
}
import { showBanner, showSection, showError, showInfo, showWarning } from './banner.js'
import { collectAnswers } from './prompts/index.js'
import { generateProject, isMonorepoProject, getWebDir, type ProjectGenerationResult } from './generators/index.js'
import { buildConfig } from './defaults.js'
import type { WizardConfig, CLIOptions } from './types.js'
import { installThemeAndPlugins, selectPlugins, selectTheme, type ThemeChoice, type PluginChoice } from './generators/theme-plugins-installer.js'
import { installProjectDependencies } from './install-dependencies.js'
import { showConfigPreview } from './preview.js'
import { errorLines } from '../utils/shown-path.js'
import { EXPERIMENTAL_TEMPLATES, experimentalNotice } from '../utils/experimental.js'
import { writeAiOnboarding } from './generators/ai-onboarding.js'
import { authMethods } from './auth-methods.js'
import { toSlug } from '../utils/slug.js'
import {
  getDefaultProductionSignIn,
  describeProductionSignInReadiness,
  type ProductionSignInResult,
} from './prompts/production-sign-in.js'

/**
 * Project info type for non-interactive mode
 */
interface ProjectInfo {
  projectName: string
  projectSlug: string
  projectDescription: string
}

interface WizardRuntime {
  generateProject(config: WizardConfig, signInProvider?: ProductionSignInResult, projectTemplate?: string, plugins?: readonly string[]): Promise<ProjectGenerationResult | void>
  installProjectDependencies(projectRoot: string): void
  buildRegistries(webDir: string): void
  /** Generate the API contracts of a web+mobile project into packages/contracts (a core without the script has none). */
  generateContracts?(webDir: string): void
}

const defaultWizardRuntime: WizardRuntime = {
  generateProject,
  installProjectDependencies,
  buildRegistries,
  generateContracts,
}

function buildRegistries(webDir: string): void {
  // Generates src/app and the registries together, as `nextspark prepare` does
  const prepareScript = join(webDir, 'node_modules/@nextsparkjs/core/scripts/build/registry/host/prepare-cli.mjs')
  execSync(`node "${prepareScript}"`, {
    cwd: webDir,
    stdio: 'inherit',
    env: process.env,
  })
}

function generateContracts(webDir: string): void {
  const script = join(webDir, 'node_modules/@nextsparkjs/core/scripts/build/registry/host/prepare-cli.mjs')
  if (!existsSync(script)) return
  execSync(`node "${script}" --contracts-only`, {
    cwd: webDir,
    stdio: 'inherit',
    env: process.env,
  })
}

/**
 * The project's name, slug and description. The wizard never asks for them: they come from the flags, and what is
 * missing is derived from the directory the project is created in (create-nextspark-app makes one named after it).
 */
function getProjectInfoFromOptions(options: CLIOptions): ProjectInfo {
  const projectName = options.name || basename(process.cwd())
  const projectSlug = options.slug || slugify(projectName)

  return {
    projectName,
    projectSlug,
    projectDescription: options.description || `${projectName} - built with NextSpark`,
  }
}

/** Directory names are the fallback source for a project name, so normalise them. */
function slugify(value: string): string {
  return toSlug(value) || 'nextspark-app'
}

/**
 * Run the complete wizard with mode support
 */
export async function runWizard(
  options: CLIOptions = {},
  runtime: WizardRuntime = defaultWizardRuntime
): Promise<void> {
  // Show welcome banner
  showBanner()

  try {
    let selectedTheme: ThemeChoice = null
    let selectedPlugins: PluginChoice[] = []
    let config: WizardConfig

    // The three questions (languages, team mode, billing): a flag answers its question, --yes answers the rest
    // with the defaults, and nothing else is asked. Name, slug and description come from the flags or the directory.
    const projectInfo = getProjectInfoFromOptions(options)
    showInfo(`Project: ${projectInfo.projectName} (${projectInfo.projectSlug})`)
    const answers = await collectAnswers({ teams: options.teams, billing: options.billing, locales: options.locales, yes: options.yes })
    config = buildConfig(projectInfo, { ...answers, projectType: options.type })

    // Template and plugins are flags only: the starter, and no plugins, unless asked for
    if (options.theme !== undefined) {
      selectedTheme = selectTheme(options.theme)
      showInfo(`Reference theme: ${selectedTheme || 'None'}`)
    }
    if (options.plugins !== undefined) {
      selectedPlugins = selectPlugins(options.plugins)
      if (selectedPlugins.length > 0) {
        showInfo(`Selected plugins: ${selectedPlugins.join(', ')}`)
      }
    }

    // Production sign-in is never configured here: the next steps say what to set
    const signInProvider: ProductionSignInResult = getDefaultProductionSignIn()

    // Experimental surfaces the choices above select: one line each, before the summary.
    if (selectedTheme && EXPERIMENTAL_TEMPLATES.includes(selectedTheme)) {
      showWarning(experimentalNotice(`The ${selectedTheme} template`))
    }
    if (selectedPlugins.some(plugin => plugin !== 'starter')) {
      showWarning(experimentalNotice('The first-party plugins (ai, langchain, social-media-publisher; --plugins)'))
    }
    if (config.billingModel !== 'free') {
      showWarning(experimentalNotice('Billing (Stripe, Polar)'))
    }

    // Show summary before generating
    showConfigSummary(config)

    // Show interactive preview of files to be created
    showConfigPreview(config, selectedTheme ?? 'starter')

    // Ask for confirmation before proceeding (skip with --yes flag)
    if (!options.yes) {
      console.log('')
      const proceed = await confirm({
        message: 'Proceed with project generation?',
        default: true,
      })

      if (!proceed) {
        console.log('')
        showInfo('Project generation cancelled. No changes were made.')
        process.exit(0)
      }
    }

    // Install @nextsparkjs/core first (required for templates)
    console.log('')
    const coreInstalled = await installCore()
    if (!coreInstalled) {
      showError('Failed to install @nextsparkjs/core. Cannot generate project.')
      process.exit(1)
    }

    // For monorepo projects, also install @nextsparkjs/mobile (required for mobile templates)
    if (config.projectType === 'web-mobile') {
      console.log('')
      const mobileInstalled = await installMobile()
      if (!mobileInstalled) {
        showError('Failed to install @nextsparkjs/mobile. Cannot generate monorepo project.')
        process.exit(1)
      }
    }

    // Generate the project
    console.log('')
    const spinner = ora({
      text: 'Generating your NextSpark project...',
      prefixText: '  ',
    }).start()

    try {
      const generation = await runtime.generateProject(config, signInProvider, selectedTheme || 'starter', selectedPlugins)
      const proxyFile = generation?.proxyFile
      if (proxyFile) {
        for (const file of proxyFile.preserved) {
          if (file === proxyFile.path) {
            showWarning(`${file} was kept and is the file Next loads in this project; core's proxy was not written or replaced.`)
          } else {
            showWarning(`${file} was kept, but Next loads ${proxyFile.path} in this project, so this file will not run; move its logic into config/hooks/proxy.ts or ${proxyFile.path}`)
          }
        }
      }
      const onboarding = writeAiOnboarding(getWebDir(process.cwd(), config))
      const preserved = Object.entries(onboarding).filter(([, state]) => state === 'preserved').map(([file]) => file.toUpperCase())
      if (preserved.length) showInfo(`Preserved existing ${preserved.join(' and ')}.`)
      spinner.succeed('Project generated successfully!')
    } catch (error) {
      spinner.fail('Failed to generate project')
      throw error
    }

    // Project templates were extracted during generation; install local plugins now.
    if (!await installThemeAndPlugins(null, selectedPlugins)) {
      throw new Error('A plugin did not install; the messages above say which.')
    }

    // Determine the web directory for monorepo projects
    const projectRoot = process.cwd()
    const webDir = getWebDir(projectRoot, config)
    const isMonorepo = isMonorepoProject(config)

    // Install all dependencies
    const installSpinner = ora({
      text: isMonorepo ? 'Installing dependencies (monorepo)...' : 'Installing dependencies...',
      prefixText: '  ',
    }).start()

    try {
      // TODO: Change back to stdio: 'pipe' once Windows issues are resolved
      installSpinner.stop()
      runtime.installProjectDependencies(projectRoot) // Always from root (works for both flat and monorepo)
      installSpinner.succeed('Dependencies installed!')
    } catch (error) {
      installSpinner.fail('Failed to install dependencies')
      throw error
    }

    // Build registries using the core's registry builder
    const registrySpinner = ora({
      text: 'Building registries...',
      prefixText: '  ',
    }).start()

    try {
      // TODO: Change back to stdio: 'pipe' once Windows issues are resolved
      registrySpinner.stop()
      runtime.buildRegistries(webDir)
      registrySpinner.succeed('Registries built!')
    } catch (error) {
      registrySpinner.fail('Failed to build registries')
      const devCmd = isMonorepo ? 'pnpm dev' : 'pnpm dev'
      console.log(chalk.yellow(`  Registries will be built automatically when you run "${devCmd}"`))
    }

    // The mobile app imports the API contracts generated from the web project's entities
    if (isMonorepo && runtime.generateContracts) {
      const contractsSpinner = ora({ text: 'Generating the API contracts...', prefixText: '  ' }).start()
      try {
        contractsSpinner.stop()
        runtime.generateContracts(webDir)
        contractsSpinner.succeed('API contracts generated (packages/contracts)!')
      } catch {
        contractsSpinner.fail('Failed to generate the API contracts')
        console.log(chalk.yellow('  Run "pnpm contracts" from the project root to generate packages/contracts'))
      }
    }

    // Show next steps
    showNextSteps(config, selectedTheme, signInProvider)
  } catch (error) {
    if (error instanceof Error) {
      if (error.message.includes('User force closed')) {
        console.log('')
        // Without a TTY nobody cancelled anything: the prompt had no one to ask.
        // That is a bad invocation, and exiting 0 made it pass for success in CI.
        if (!process.stdin.isTTY) {
          showError(
            'This run is not interactive, and the wizard still needed input. ' +
            'Pass --yes to take the defaults (optionally with --teams, --billing, --locales, ' +
            '--name, --slug, --description, --type, --theme), or run it in a terminal.'
          )
          process.exit(1)
        }
        showInfo('Wizard cancelled. No changes were made.')
        process.exit(0)
      }
      const [first, ...rest] = errorLines(error)
      showError(first)
      for (const line of rest) console.log(chalk.red(line))
    }
    process.exit(1)
  }
}

/**
 * Display configuration summary before generating
 */
function showConfigSummary(config: WizardConfig): void {
  console.log('')
  console.log(chalk.cyan('  ' + '='.repeat(60)))
  console.log(chalk.bold.white('  Configuration Summary'))
  console.log(chalk.cyan('  ' + '='.repeat(60)))
  console.log('')

  console.log(chalk.white('  Project:'))
  console.log(chalk.gray(`    Name: ${chalk.white(config.projectName)}`))
  console.log(chalk.gray(`    Slug: ${chalk.white(config.projectSlug)}`))
  console.log(chalk.gray(`    Description: ${chalk.white(config.projectDescription)}`))
  console.log(chalk.gray(`    Type: ${chalk.white(config.projectType === 'web-mobile' ? 'Web + Mobile (Monorepo)' : 'Web only')}`))
  console.log('')

  console.log(chalk.white('  Team Mode:'))
  console.log(chalk.gray(`    Mode: ${chalk.white(config.teamMode)}`))
  console.log(chalk.gray(`    Roles: ${chalk.white(config.teamRoles.join(', '))}`))
  console.log('')

  console.log(chalk.white('  Internationalization:'))
  console.log(chalk.gray(`    Default: ${chalk.white(config.defaultLocale)}`))
  console.log(chalk.gray(`    Languages: ${chalk.white(config.supportedLocales.join(', '))}`))
  console.log('')

  console.log(chalk.white('  Billing:'))
  console.log(chalk.gray(`    Model: ${chalk.white(config.billingModel)}`))
  console.log(chalk.gray(`    Currency: ${chalk.white(config.currency.toUpperCase())}`))
  console.log('')

  console.log(chalk.white('  Features:'))
  const enabledFeatures = Object.entries(config.features)
    .filter(([_, enabled]) => enabled)
    .map(([feature]) => feature)
  console.log(chalk.gray(`    Enabled: ${chalk.white(enabledFeatures.join(', ') || 'None')}`))
  console.log('')

  console.log(chalk.white('  Authentication:'))
  console.log(chalk.gray(`    Registration: ${chalk.white(formatRegistrationMode(config.auth.registrationMode))}`))
  const enabledAuth = [...authMethods(config.auth).map(formatAuthMethod), ...(config.auth.emailVerification ? ['Email Verification'] : [])]
  console.log(chalk.gray(`    Methods: ${chalk.white(enabledAuth.join(', ') || 'None')}`))
  console.log('')

  console.log(chalk.white('  Dashboard:'))
  const enabledDashboard = Object.entries(config.dashboard)
    .filter(([_, enabled]) => enabled)
    .map(([feature]) => formatDashboardFeature(feature))
  console.log(chalk.gray(`    Features: ${chalk.white(enabledDashboard.join(', ') || 'None')}`))
  console.log('')

  console.log(chalk.white('  Dev Tools:'))
  const enabledDevTools = Object.entries(config.dev)
    .filter(([_, enabled]) => enabled)
    .map(([tool]) => formatDevTool(tool))
  console.log(chalk.gray(`    Enabled: ${chalk.white(enabledDevTools.join(', ') || 'None')}`))
}

/**
 * Format registration mode for display
 */
function formatRegistrationMode(mode: string): string {
  const mapping: Record<string, string> = {
    'open': 'Open (anyone can register)',
    'domain-restricted': 'Domain-Restricted (Google OAuth only)',
    'invitation-only': 'Invitation-Only',
  }
  return mapping[mode] || mode
}

/**
 * Format authentication method name for display
 */
function formatAuthMethod(method: string): string {
  const mapping: Record<string, string> = {
    'email-otp': 'Email code',
    'email-password': 'Email/Password',
    google: 'Google',
  }
  return mapping[method] || method
}

/**
 * Format dashboard feature name for display
 */
function formatDashboardFeature(feature: string): string {
  const mapping: Record<string, string> = {
    search: 'Search',
    notifications: 'Notifications',
    themeToggle: 'Theme Toggle',
    sidebarCollapsed: 'Sidebar Collapsed',
  }
  return mapping[feature] || feature
}

/**
 * Format dev tool name for display
 */
function formatDevTool(tool: string): string {
  const mapping: Record<string, string> = {
    devKeyring: 'Dev Keyring',
  }
  return mapping[tool] || tool
}

/**
 * Display next steps after successful generation
 */
function showNextSteps(
  config: WizardConfig,
  referenceTheme: ThemeChoice = null,
  signInProvider: ProductionSignInResult = getDefaultProductionSignIn()
): void {
  const isMonorepo = config.projectType === 'web-mobile'

  console.log('')
  console.log(chalk.cyan('  ' + '='.repeat(60)))
  console.log(chalk.bold.green('  ✨ NextSpark project ready!'))
  console.log(chalk.cyan('  ' + '='.repeat(60)))
  console.log('')

  // Production sign-in readiness — always shown, never omits the local-only
  // warning: password login is never an automatic production fallback (#202).
  const readinessLines = describeProductionSignInReadiness(signInProvider)
  const readinessColor = signInProvider.postponed ? chalk.yellow : chalk.green
  for (const line of readinessLines) {
    console.log(readinessColor(`  ${line}`))
  }
  console.log('')

  console.log(chalk.bold.white('  Next steps:'))
  console.log('')

  // Step 1: Configure .env
  const envPath = isMonorepo ? 'web/.env' : '.env'
  console.log(chalk.white('  1. Configure your environment:'))
  console.log(chalk.gray(`     Edit ${envPath} with your credentials:`))
  console.log('')
  console.log(chalk.yellow('     DATABASE_URL'))
  console.log(chalk.gray('     PostgreSQL connection string'))
  console.log(chalk.gray(`     Recommended: ${chalk.cyan('https://supabase.com')} | ${chalk.cyan('https://neon.com')}`))
  console.log('')
  console.log(chalk.yellow('     BETTER_AUTH_SECRET'))
  console.log(chalk.gray('     Already generated in .env; to replace it:'))
  console.log(chalk.cyan('     openssl rand -base64 32'))
  console.log('')

  // Step 2: Run migrations
  console.log(chalk.white('  2. Run database migrations:'))
  console.log(chalk.cyan('     pnpm db:migrate'))
  console.log(chalk.gray('     Local development with sample users and content: pnpm db:seed'))
  console.log('')

  // Step 3: Start dev server
  console.log(chalk.white('  3. Start the development server:'))
  console.log(chalk.cyan('     pnpm dev'))
  console.log('')

  let nextStep = 4

  // Mobile-specific step for monorepo
  if (isMonorepo) {
    console.log(chalk.white(`  ${nextStep}. (Optional) Start the mobile app:`))
    console.log(chalk.cyan('     pnpm dev:mobile'))
    console.log(chalk.gray('     Or: cd mobile && pnpm start'))
    console.log('')
    nextStep++
  }

  console.log(chalk.white(`  ${nextStep}. (Optional) Install the legacy AI workflow pack:`))
  console.log(chalk.cyan('     nextspark setup:ai'))
  console.log('')

  // Footer info
  console.log(chalk.gray('  ' + '-'.repeat(60)))

  if (isMonorepo) {
    console.log(chalk.gray(`  Structure: ${chalk.white('Monorepo (web/ + mobile/)')}`))
    console.log(chalk.gray(`  Web project: ${chalk.white('web/')}`))
    console.log(chalk.gray(`  Mobile app: ${chalk.white('mobile/')}`))
  } else {
    console.log(chalk.gray(`  Project source: ${chalk.white('./')}`))
  }

  if (referenceTheme) {
    console.log(chalk.gray(`  Template origin: ${chalk.white(referenceTheme)}`))
  }

  console.log(chalk.gray(`  Docs: ${chalk.cyan('https://nextspark.dev/docs')}`))
  console.log('')
}

/**
 * Find local tarball for core package
 * Looks for .tgz files in current directory
 */
function findLocalCoreTarball(): string | null {
  const cwd = process.cwd()

  try {
    const files = readdirSync(cwd)
    const coreTarball = files.find((f) =>
      f.includes('nextsparkjs-core') && f.endsWith('.tgz')
    )
    if (coreTarball) {
      return join(cwd, coreTarball)
    }
  } catch {
    // Ignore errors
  }

  return null
}

/**
 * `-w ` when the current directory is a pnpm workspace root, where `pnpm add`
 * stops with ERR_PNPM_ADDING_TO_ROOT without it; create-nextspark-app starts
 * every project with a pnpm-workspace.yaml. Outside a workspace pnpm rejects
 * the flag, so it is left out there.
 */
function pnpmWorkspaceRootFlag(): string {
  return existsSync(join(process.cwd(), 'pnpm-workspace.yaml')) ? '-w ' : ''
}

/**
 * Check if core is already installed
 */
function isCoreInstalled(): boolean {
  const corePath = join(process.cwd(), 'node_modules', '@nextsparkjs', 'core')
  return existsSync(corePath)
}

/**
 * Install @nextsparkjs/core package
 * Required before project generation (provides templates)
 */
async function installCore(): Promise<boolean> {
  // Skip if already installed
  if (isCoreInstalled()) {
    return true
  }

  const spinner = ora({
    text: 'Installing @nextsparkjs/core...',
    prefixText: '  ',
  }).start()

  try {
    // Check for local tarball first
    const localTarball = findLocalCoreTarball()

    // Pin to the CLI's exact version (not the `latest` dist-tag) so the install
    // is deterministic regardless of npm dist-tags or a stale pnpm cache.
    let packageSpec = `@nextsparkjs/core@${getCliVersion()}`
    if (localTarball) {
      packageSpec = localTarball
      spinner.text = 'Installing @nextsparkjs/core from local tarball...'
    }

    const installCmd = `pnpm add ${pnpmWorkspaceRootFlag()}${packageSpec}`

    // TODO: Change back to stdio: 'pipe' once Windows issues are resolved
    spinner.stop()
    execSync(installCmd, {
      stdio: 'inherit',
      cwd: process.cwd(),
    })

    spinner.succeed(chalk.green('@nextsparkjs/core installed successfully!'))
    return true
  } catch (error) {
    // A non-zero exit means the install did not finish, even when the package
    // already landed in node_modules.
    spinner.fail(chalk.red('Failed to install @nextsparkjs/core'))
    if (error instanceof Error) {
      console.log(chalk.red(`  Error: ${error.message}`))
    }
    console.log(chalk.gray('  Hint: Make sure the package is available (npm registry or local tarball)'))
    return false
  }
}

/**
 * Check if mobile is already installed
 */
function isMobileInstalled(): boolean {
  const mobilePath = join(process.cwd(), 'node_modules', '@nextsparkjs', 'mobile')
  return existsSync(mobilePath)
}

/**
 * Find local tarball for mobile package
 */
function findLocalMobileTarball(): string | null {
  const cwd = process.cwd()

  try {
    const files = readdirSync(cwd)
    const mobileTarball = files.find((f) =>
      f.includes('nextsparkjs-mobile') && f.endsWith('.tgz')
    )
    if (mobileTarball) {
      return join(cwd, mobileTarball)
    }
  } catch {
    // Ignore errors
  }

  return null
}

/**
 * Install @nextsparkjs/mobile package
 * Required before monorepo project generation (provides mobile templates)
 */
async function installMobile(): Promise<boolean> {
  // Skip if already installed
  if (isMobileInstalled()) {
    return true
  }

  const spinner = ora({
    text: 'Installing @nextsparkjs/mobile...',
    prefixText: '  ',
  }).start()

  try {
    // Check for local tarball first
    const localTarball = findLocalMobileTarball()

    // Pin to the CLI's exact version (not the `latest` dist-tag) so the install
    // is deterministic regardless of npm dist-tags or a stale pnpm cache. This
    // prevents mobile@<old> being pulled while core/cli are <new>.
    let packageSpec = `@nextsparkjs/mobile@${getCliVersion()}`
    if (localTarball) {
      packageSpec = localTarball
      spinner.text = 'Installing @nextsparkjs/mobile from local tarball...'
    }

    const installCmd = `pnpm add ${pnpmWorkspaceRootFlag()}${packageSpec}`

    spinner.stop()
    execSync(installCmd, {
      stdio: 'inherit',
      cwd: process.cwd(),
    })

    spinner.succeed(chalk.green('@nextsparkjs/mobile installed successfully!'))
    return true
  } catch (error) {
    // A non-zero exit means the install did not finish, even when the package
    // already landed in node_modules.
    spinner.fail(chalk.red('Failed to install @nextsparkjs/mobile'))
    if (error instanceof Error) {
      console.log(chalk.red(`  Error: ${error.message}`))
    }
    console.log(chalk.gray('  Hint: Make sure the package is available (npm registry or local tarball)'))
    return false
  }
}
