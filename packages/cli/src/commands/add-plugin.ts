import chalk from '../utils/colors.js'
import ora from 'ora'
import { fetchPackage } from '../lib/package-fetcher.js'
import { validatePlugin } from '../lib/validator.js'
import { installPlugin, extractPluginName } from '../lib/installer.js'
import { runPostinstall } from '../lib/postinstall/index.js'
import { checkTemplates } from '../lib/postinstall/templates.js'
import { installWorkspaceDependencies, dependencyInstallNotice } from '../lib/workspace-dependencies.js'
import { existsSync, readFileSync } from 'fs'
import { join } from 'path'
import { printExperimentalNotice } from '../utils/experimental.js'
import { packageText } from '../utils/shown-path.js'
import { addPluginEntityPermissions } from '../utils/plugin-permissions.js'
import type { DependencyOwner, InstallOptions, PeerDepIssue, PostinstallContext } from '../types/nextspark-package.js'

interface AddPluginOptions extends InstallOptions {
  installingPlugins?: Set<string>
  /**
   * Given by a caller that installs dependencies once for everything it adds;
   * this call then records its own there instead of installing them.
   */
  pendingDependencies?: DependencyOwner[]
}

/** Prints a missing peer as a warning; an installed one outside the range throws, before anything is written. */
export function reportPeerDepIssues(issues: PeerDepIssue[]): void {
  for (const issue of issues.filter(i => i.severity !== 'error')) {
    console.log(chalk.yellow(`  ⚠ Peer dependency ${packageText(issue.name)}@${packageText(issue.required)} is not installed in this project`))
  }
  const errors = issues.filter(i => i.severity === 'error')
  if (errors.length > 0) {
    throw new Error(
      `Incompatible peer dependencies:\n${errors.map(i => `  ✗ ${packageText(i.name)}: the plugin requires ${packageText(i.required)}, installed ${packageText(i.installed)}`).join('\n')}`
    )
  }
}

export async function addPlugin(
  packageSpec: string,
  options: AddPluginOptions = {}
): Promise<void> {
  const spinner = ora(`Adding plugin ${packageSpec}`).start()

  let cleanup: (() => void) | null = null
  const pendingDependencies = options.pendingDependencies ?? []

  try {
    // Pre-checks
    if (!existsSync(join(process.cwd(), 'nextspark.config.ts'))) {
      throw new Error('nextspark.config.ts not found. Run "nextspark init" first.')
    }

    // Fetch package
    spinner.text = 'Downloading package...'
    const version = options.version ?? lockstepVersion(packageSpec)
    const { packageJson, extractedPath, cleanup: cleanupFn } = await fetchPackage(
      packageSpec,
      version
    )
    cleanup = cleanupFn

    // Validate
    spinner.text = 'Validating plugin...'
    const validation = validatePlugin(packageJson, extractedPath)

    if (!validation.valid) {
      throw new Error(`Invalid plugin:\n${validation.errors.map(e => `  ✗ ${e}`).join('\n')}`)
    }

    if (validation.warnings.length > 0) {
      validation.warnings.forEach(w => console.log(chalk.yellow(`  ⚠ ${packageText(w)}`)))
    }
    reportPeerDepIssues(validation.peerDepIssues)

    // What postinstall can refuse is refused now, before the plugin is copied or registered: a rejection leaves the project as it was (#669)
    const coreVersion = getCoreVersion()
    const context: PostinstallContext = {
      projectRoot: process.cwd(),
      pluginName: extractPluginName(packageJson.name),
      coreVersion,
      timestamp: Date.now(),
      installingPlugins: options.installingPlugins || new Set([packageSpec]),
      pendingDependencies,
      pluginVersion: isLockstepSpec(packageSpec) ? version : undefined
    }
    const templates = options.skipPostinstall ? undefined : packageJson.nextspark?.postinstall?.templates
    if (templates?.length) checkTemplates(templates, extractedPath, context)

    // Install
    spinner.text = 'Installing plugin...'
    spinner.stop()

    const result = await installPlugin(extractedPath, packageJson, options)

    // A dry run ends here: installPlugin listed what it would do, and the postinstall hooks (env vars, templates,
    // migrations, required plugins) would write too, so they do not run either (#629)
    if (options.dryRun) {
      const hooks = options.skipPostinstall ? undefined : packageJson.nextspark?.postinstall
      const steps = hooks && [
        hooks.envVars?.length && `environment variables (${hooks.envVars.map(v => packageText(v.key)).join(', ')})`,
        hooks.templates?.length && `templates (${hooks.templates.length})`,
        hooks.migrations?.length && `migrations (${hooks.migrations.length})`,
        hooks.requiredPlugins?.length && `required plugins (${hooks.requiredPlugins.map(packageText).join(', ')})`,
        hooks.script && 'a custom script',
      ].filter(Boolean)
      if (steps?.length) console.log(chalk.cyan(`\n  [Dry Run] A real install would also run these postinstall steps, skipped here: ${steps.join('; ')}.`))
      console.log(chalk.green(`\n  Dry run: nothing was written. Run without --dry-run to install plugin ${result.name}.`))
      return
    }

    // Postinstall
    if (!options.skipPostinstall) {
      await runPostinstall(packageJson, result.installedPath, context)
    }

    // The entities of the plugin get permissions, or the menu lists them to roles that get a 403 (#645)
    const permitted = addPluginEntityPermissions(process.cwd(), result.installedPath, result.name)
    if (permitted.length > 0) {
      console.log(chalk.gray(`    Permissions added to config/permissions.config.ts for: ${permitted.join(', ')}`))
    }

    pendingDependencies.push({
      name: result.name,
      dir: process.cwd(),
      dependencies: packageJson.dependencies,
    })
    if (!options.pendingDependencies) {
      const notice = dependencyInstallNotice(
        installWorkspaceDependencies(pendingDependencies, { skipDeps: options.skipDeps })
      )
      if (notice) console.log(chalk.yellow(`\n  ⚠ ${notice}`))
    }

    console.log(chalk.green(`\n  ✓ Plugin ${result.name} installed successfully!`))
    console.log(chalk.gray(`    Location: plugins/${result.name}/`))

  } catch (error) {
    spinner.fail('Failed to add plugin')
    if (error instanceof Error) {
      console.log(chalk.red(`  ${error.message}`))
    }
    throw error
  } finally {
    if (cleanup) cleanup()
  }
}

/** An unversioned `@nextsparkjs/*` npm name: these packages release in lockstep with core. */
export function isLockstepSpec(packageSpec: string): boolean {
  return packageSpec.startsWith('@nextsparkjs/') && !packageSpec.slice(1).includes('@') &&
    !packageSpec.endsWith('.tgz') && !packageSpec.startsWith('/') && !packageSpec.startsWith('./')
}

/**
 * The version an unversioned `@nextsparkjs/*` package installs at: the core installed in the project, never the
 * `latest` tag (#475). Anything else (a path, a name with a version, another scope) is left as it was given.
 */
function lockstepVersion(packageSpec: string): string | undefined {
  if (!isLockstepSpec(packageSpec)) return undefined
  const core = getCoreVersion()
  if (core === '0.0.0') {
    throw new Error(`Could not read the version of @nextsparkjs/core installed in this project, so ${packageSpec} cannot be matched to it. Install the project's dependencies, or pass --version.`)
  }
  return core
}

function getCoreVersion(): string {
  const pkgPath = join(process.cwd(), 'node_modules', '@nextsparkjs', 'core', 'package.json')
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf-8'))
      return pkg.version || '0.0.0'
    } catch {
      return '0.0.0'
    }
  }
  return '0.0.0'
}

/**
 * The `add:plugin` command. addPlugin has already printed why it failed, so a failure
 * only sets the exit code: the CLI parses synchronously, and a rejection left to
 * Node exits 0 wherever unhandled rejections only warn.
 */
export async function addPluginCommand(packageSpec: string, options: Record<string, unknown>): Promise<void> {
  printExperimentalNotice('add:plugin')
  try {
    await addPlugin(packageSpec, {
      force: options.force as boolean,
      // commander exposes --no-deps as `deps: false`
      skipDeps: options.deps === false,
      dryRun: options.dryRun as boolean,
      skipPostinstall: options.skipPostinstall as boolean,
      version: options.version as string
    })
  } catch {
    process.exitCode = 1
  }
}
