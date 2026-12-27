/**
 * Generators Index
 *
 * Orchestrates all generators to create the complete project.
 * Supports both flat (web-only) and monorepo (web+mobile) structures.
 */

import fs from 'fs-extra'
import path from 'path'
import semver from 'semver'
import { fileURLToPath } from 'url'
import type { WizardConfig } from '../types.js'
import {
  copyStarterTheme,
  readTemplateDependencies,
  updateThemeConfig,
  updateDevConfig,
  updateAppConfig,
  updateBillingConfig,
  updateMigrations,
  updateRolesConfig,
  updateTestFiles,
} from './theme-renamer.js'
import {
  updatePermissionsConfig,
  updateEntityPermissions,
  updateDashboardConfig,
  generateEnvExample,
  updateReadme,
  updateAuthConfig,
  updateDashboardUIConfig,
  updateDevToolsConfig,
  copyEnvExampleToEnv,
} from './config-generator.js'
import { processI18n } from './messages-generator.js'
import { copyContentFeatures, pruneUnselectedContentFeatures } from './content-features-generator.js'
import { getTemplatesDir } from './templates-dir.js'
import { setPackageEntries } from './workspace-yaml.js'
// Theme & Plugin installation
import { installThemeAndPlugins } from './theme-plugins-installer.js'
// DX improvement generators
import { writeGitignore } from './git-init.js'
// Production sign-in provider (Step 202)
import { writeProductionSignInEnv } from './production-sign-in-env.js'
import { getDefaultProductionSignIn, type ProductionSignInResult } from '../prompts/production-sign-in.js'
// Monorepo generator
import { generateMonorepoStructure, isMonorepoProject, VERSIONS, getWebDir, reconcileMobileSampleEntities } from './monorepo-generator.js'
import { isLocalPackageRef } from './local-package-refs.js'
import { rangeFromCore, readCoreManifest } from './core-ranges.js'
import { writeProxyFile, type ProxyFileResult } from './proxy-file-writer.js'
import { isPreviousTemplate, readPreviousTemplates } from '../../utils/previous-templates.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

/**
 * Resolve the version to pin @nextsparkjs/* dependencies to.
 *
 * All NextSpark packages are released in lockstep, so the generated project
 * pins every @nextsparkjs/* dependency to the exact version of the CLI that
 * generated it. This avoids the "version Frankenstein" where `latest` resolves
 * to different versions at different moments (e.g. across the web/ and mobile/
 * installs of a monorepo). Falls back to 'latest' if the version can't be read.
 */
function getNextSparkVersion(): string {
  try {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '../package.json'), 'utf-8'))
    return pkg.version || 'latest'
  } catch {
    return 'latest'
  }
}

export {
  copyStarterTheme,
  updateThemeConfig,
  updateDevConfig,
  updateAppConfig,
  updateBillingConfig,
  updateMigrations,
  updateRolesConfig,
  updateTestFiles,
  updatePermissionsConfig,
  updateEntityPermissions,
  updateDashboardConfig,
  generateEnvExample,
  updateReadme,
  processI18n,
  updateAuthConfig,
  updateDashboardUIConfig,
  updateDevToolsConfig,
  copyContentFeatures,
  copyEnvExampleToEnv,
  // Theme & Plugin installation
  installThemeAndPlugins,
  // Production sign-in provider
  writeProductionSignInEnv,
  // Monorepo generators
  generateMonorepoStructure,
  isMonorepoProject,
  getWebDir,
}

// Cache the templates directory to avoid recalculating after chdir
let cachedTemplatesDir: string | null = null;

/**
 * Copy core project files (app/, public/, config files)
 * Uses cached templates directory to work correctly after chdir
 *
 * The web app of a web-mobile project gets no pnpm-workspace.yaml: the one at
 * the repository root already lists web/ and its themes and plugins, and holds
 * the build allowlist. pnpm takes the nearest pnpm-workspace.yaml as the root
 * of the workspace, so one in web/ makes every pnpm command run there install
 * web/ as a workspace of its own first, which pnpm 11 then fails over the build
 * scripts that file does not allow.
 */
/**
 * Root-level files and directories copied from packages/core/templates/ into
 * every generated project (both flat and, for the web app, monorepo layouts —
 * see generateProject below). `force: true` overwrites whatever is already
 * there, for files core owns outright; `force: false` writes the file only
 * when the project doesn't already have one, so a copy the project customized
 * (or wrote itself) is never overwritten.
 *
 * instrumentation.ts re-exports core's register(), which calls
 * logAuthReadinessAtStartup() and initializes scheduled actions at server
 * startup (see packages/core/templates/instrumentation.ts and
 * packages/core/docs/06-authentication/12-passwordless-preset.md's "Startup
 * re-validation" section) — force: false so a project's own instrumentation.ts
 * is left alone; an unchanged copy of an earlier template is replaced
 * (copyProjectFiles). It goes in src/, beside src/app: `next build` looks for
 * the hook there only, and leaves a root one out of standalone and webpack
 * builds (#297).
 */
export const PROJECT_ROOT_ITEMS: Array<{ src: string; dest: string; force: boolean }> = [
  // lib/ ships project-local modules the generated routes load (e.g.
  // @/lib/billing/{stripe,polar}-webhook-extensions). Without it `next build`
  // fails to resolve those dynamic imports.
  { src: 'lib', dest: 'lib', force: true },
  { src: 'public', dest: 'public', force: true },
  // proxy.ts is written by writeProxyFile below: Next 15 only loads it under
  // its old name, so the file name depends on the project's Next version
  { src: 'next.config.mjs', dest: 'next.config.mjs', force: true },
  { src: 'tsconfig.json', dest: 'tsconfig.json', force: true },
  { src: 'postcss.config.mjs', dest: 'postcss.config.mjs', force: true },
  { src: 'i18n.ts', dest: 'i18n.ts', force: true },
  // pnpm-workspace.yaml is merged, not copied, and only into a web-only project: see mergeWorkspaceYaml below
  // Note: .npmrc with shamefully-hoist=true is created by create-nextspark-app
  // For monorepo projects, monorepo-generator.ts creates a more specific .npmrc with expo/react-native patterns
  { src: 'tsconfig.cypress.json', dest: 'tsconfig.cypress.json', force: false },
  { src: 'cypress.d.ts', dest: 'cypress.d.ts', force: false },
  { src: 'eslint.config.mjs', dest: 'eslint.config.mjs', force: false },
  { src: 'scripts/cy-run-prod.cjs', dest: 'scripts/cy-run-prod.cjs', force: false },
  { src: 'instrumentation.ts', dest: 'src/instrumentation.ts', force: false },
]

/** Whether the project's `instrumentation.ts` is byte for byte an earlier core template, so core's to replace. */
export async function isUnchangedEarlierTemplate(src: string, destPath: string, templatesDir: string): Promise<boolean> {
  if (src !== 'instrumentation.ts') return false
  return isPreviousTemplate('instrumentation.ts', await fs.readFile(destPath, 'utf-8'), readPreviousTemplates(templatesDir))
}

async function copyProjectFiles(config: WizardConfig): Promise<ProxyFileResult | null> {
  if (!cachedTemplatesDir) {
    throw new Error('Templates directory not cached. Call cacheTemplatesDir() first.')
  }
  const templatesDir = cachedTemplatesDir
  const projectDir = process.cwd()

  for (const item of PROJECT_ROOT_ITEMS) {
    const srcPath = path.join(templatesDir, item.src)
    const destPath = path.join(projectDir, item.dest)

    // A project's own root instrumentation.ts stays the only one: nextspark prepare moves it or says how (#297)
    if (item.src === 'instrumentation.ts' && await fs.pathExists(path.join(projectDir, 'instrumentation.ts'))) continue

    if (await fs.pathExists(srcPath)) {
      if (item.force || !await fs.pathExists(destPath) || await isUnchangedEarlierTemplate(item.src, destPath, templatesDir)) {
        await fs.copy(srcPath, destPath)
      }
    }
  }

  const proxyFile = await writeProxyFile(templatesDir, projectDir, 'src')

  if (!isMonorepoProject(config)) {
    await mergeWorkspaceYaml(
      path.join(templatesDir, 'pnpm-workspace.yaml'),
      path.join(projectDir, 'pnpm-workspace.yaml')
    )
  }

  return proxyFile
}

/**
 * Ensure a project has the root-first workspace template without discarding
 * package-manager policy already present in the destination.
 *
 * Overwriting it wholesale used to drop the rest of the file — on pnpm 11 that
 * includes `allowBuilds`, the allowlist create-nextspark-app writes so
 * dependency install scripts run at all, and it can also hold the user's own
 * overrides or catalogs.
 */
export async function mergeWorkspaceYaml(templatePath: string, destPath: string): Promise<void> {
  if (!await fs.pathExists(templatePath)) {
    return
  }

  if (!await fs.pathExists(destPath)) {
    await fs.copy(templatePath, destPath)
    return
  }

  // Root-first source and local plugins are not independent workspace packages.
  const existing = await fs.readFile(destPath, 'utf-8')
  await fs.writeFile(destPath, setPackageEntries(existing, []))
}

/**
 * Point Turbopack's root at the monorepo root (parent of web/).
 *
 * The shared next.config.mjs template sets `turbopack.root: __dirname`, which is
 * correct for flat projects (node_modules lives alongside the config). In a
 * monorepo (web/ + mobile/), pnpm hoists dependencies to the repo root, so the
 * `next` package is symlinked from a store OUTSIDE web/. Turbopack refuses to
 * compile files outside its root, so it must be raised to the parent directory.
 *
 * Must be called from within the web directory (process.cwd() === webDir).
 */
async function patchTurbopackRootForMonorepo(): Promise<void> {
  const configPath = path.resolve(process.cwd(), 'next.config.mjs')
  if (!await fs.pathExists(configPath)) {
    return
  }
  const content = await fs.readFile(configPath, 'utf-8')
  // Only rewrite the default `root: __dirname` produced by the template.
  const patched = content.replace(
    /(turbopack:\s*\{\s*root:\s*)__dirname(\s*,?\s*\})/,
    "$1path.resolve(__dirname, '..')$2"
  )
  if (patched !== content) {
    await fs.writeFile(configPath, patched, 'utf-8')
  }
}

/**
 * Update or create package.json with required scripts and dependencies
 */
export async function updatePackageJson(
  config: WizardConfig,
  templateDependencies: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } = {}
): Promise<void> {
  const packageJsonPath = path.resolve(process.cwd(), 'package.json')

  // Create package.json if it doesn't exist
  let packageJson: {
    name?: string
    version?: string
    private?: boolean
    scripts?: Record<string, string>
    dependencies?: Record<string, string>
    devDependencies?: Record<string, string>
  }
  if (!await fs.pathExists(packageJsonPath)) {
    packageJson = {
      name: isMonorepoProject(config) ? 'web' : config.projectSlug,
      version: '0.1.0',
      private: true,
      scripts: {},
      dependencies: {},
      devDependencies: {},
    }
  } else {
    packageJson = await fs.readJson(packageJsonPath)
  }

  // Ensure scripts object exists
  packageJson.scripts = packageJson.scripts || {}

  // Add NextSpark scripts (using CLI commands where possible)
  const scriptsToAdd: Record<string, string> = {
    'dev': 'nextspark dev',
    'build': 'nextspark build',
    'start': 'next start',
    'lint': 'eslint .',
    'build:registries': 'nextspark prepare',
    'db:migrate': 'nextspark db:migrate',
    'db:seed': 'nextspark db:seed',
    'update-core': 'node node_modules/@nextsparkjs/core/scripts/maintenance/update-core.mjs',
    'test': 'node node_modules/@nextsparkjs/core/scripts/test/jest.mjs',
    'cy:open': 'node node_modules/@nextsparkjs/core/scripts/test/cy.mjs open',
    'cy:run': 'node node_modules/@nextsparkjs/core/scripts/test/cy.mjs run',
    'cy:tags': 'node node_modules/@nextsparkjs/core/scripts/test/cy.mjs tags',
    'cy:run:prod': 'node scripts/cy-run-prod.cjs',
    'allure:generate': 'allure generate tests/cypress/allure-results --clean -o tests/cypress/allure-report',
    'allure:open': 'allure open tests/cypress/allure-report',
  }

  for (const [name, command] of Object.entries(scriptsToAdd)) {
    if (!packageJson.scripts[name]) {
      packageJson.scripts[name] = command
    }
  }

  // Ensure dependencies object exists
  packageJson.dependencies = packageJson.dependencies || {}
  packageJson.devDependencies = packageJson.devDependencies || {}

  // Pin all @nextsparkjs/* packages to the CLI's version for a coherent install
  const nsVersion = getNextSparkVersion()

  // Core dependencies (required for Next.js + NextSpark)
  const depsToAdd: Record<string, string> = {
    // NextSpark
    '@nextsparkjs/core': nsVersion,
    '@nextsparkjs/cli': nsVersion,
    // Next.js + React
    // next/better-auth/next-intl vetted floors, kept in lockstep with this
    // monorepo's own pnpm.overrides in package.json -- see create-nextspark-app's
    // create.ts for the full rationale. better-auth is deliberately tilde-ranged
    // (not caret): core is tested against one minor line, and its migrations
    // (038) and `db:migrate`'s auth schema check follow that line's schema.
    'next': '~16.4.5',
    'react': '^19.2.0',
    'react-dom': '^19.2.0',
    // Auth
    'better-auth': '~1.7.27',
    // The exact version better-auth pins, which @better-auth/core requires as a peer
    '@better-fetch/fetch': '1.3.3',
    // i18n
    'next-intl': '^4.11.0',
    // Build tools
    'jiti': '^2.0.0',
    // Database
    // drizzle-orm >= 0.45.2 fixes GHSA-gpj5-g38j-94v9 (SQL injection via mis-escaped
    // SQL identifiers, HIGH). better-auth 1.6.x already prefers ^0.45.2 as peer.
    'drizzle-orm': '^0.45.2',
    'postgres': '^3.4.5',
    // State & Data
    '@tanstack/react-query': '^5.64.2',
    // Forms & Validation
    'zod': '^4.6.6',
    'react-hook-form': '^7.54.2',
    '@hookform/resolvers': '^5.0.1',
    // UI
    'tailwindcss': '^4.0.0',
    'class-variance-authority': '^0.7.1',
    'clsx': '^2.1.1',
    'tailwind-merge': '^2.6.0',
    'lucide-react': '^0.469.0',
    'sonner': '^1.7.4',
    // Utilities
    'date-fns': '^4.1.0',
    'nanoid': '^5.0.9',
    'slugify': '^1.6.6',
    // Imported directly by shipped app routes (devtools docs/tests + media upload).
    // Declared as direct deps so `next build` can resolve them under pnpm
    // (they would otherwise only exist as transitive @nextsparkjs/core deps).
    'gray-matter': '^4.0.3',
    '@vercel/blob': '^2.8.2',
  }

  // The ranges above are the wizard's own; where core declares the same dependency the project takes
  // core's, so it never starts below it and update-core has nothing to list under "Not moved" (#397).
  const core = readCoreManifest(cachedTemplatesDir ?? getTemplatesDir())
  for (const [name, version] of Object.entries(depsToAdd)) {
    if (!name.startsWith('@nextsparkjs/')) depsToAdd[name] = rangeFromCore(name, version, core)
  }

  for (const [name, version] of Object.entries(depsToAdd)) {
    // Always (re)pin our packages to the CLI version for a coherent install;
    // pnpm may have resolved a different version during the initial install.
    // EXCEPT when the existing spec is already an explicit local reference
    // (file:/link:/workspace:) — that's never something pnpm "resolved", it's
    // someone deliberately pointing this dependency at a local tarball or
    // workspace package (the /do:test-package validation flow installs one
    // before running `nextspark init`), and clobbering it back to a published
    // npm version silently invalidates the whole point of testing local
    // changes before publishing them (#130).
    if (name.startsWith('@nextsparkjs/')) {
      if (!isLocalPackageRef(packageJson.dependencies[name])) {
        packageJson.dependencies[name] = version
      }
    } else if (!packageJson.dependencies[name]) {
      packageJson.dependencies[name] = version
    } else if (name === 'next' && semver.valid(packageJson.dependencies[name]) && semver.satisfies(packageJson.dependencies[name], version)) {
      // create-nextspark-app installs an exact next and pnpm may save it exact, which would keep the project
      // off later patches. A tilde on that version keeps it inside the supported range, and the install that
      // follows the wizard updates the lockfile to match (#485).
      packageJson.dependencies[name] = `~${packageJson.dependencies[name]}`
    }
  }

  // Ensure devDependencies object exists
  packageJson.devDependencies = packageJson.devDependencies || {}

  // Dev dependencies
  const devDepsToAdd: Record<string, string> = {
    // TypeScript
    'typescript': '^5.7.3',
    '@types/node': '^22.10.7',
    '@types/react': '^19.0.7',
    '@types/react-dom': '^19.0.3',
    // Tailwind
    '@tailwindcss/postcss': '^4.0.0',
    // ESLint
    'eslint': '^9.18.0',
    'eslint-config-next': '~16.4.5',
    // Database
    'drizzle-kit': '^0.31.4',
    // Jest
    'jest': '^29.7.0',
    'ts-jest': '^29.2.5',
    'ts-node': '^10.9.2',
    '@types/jest': '^29.5.14',
    '@testing-library/jest-dom': '^6.6.3',
    '@testing-library/react': '^16.3.0',
    'jest-environment-jsdom': '^29.7.0',
    // Cypress
    'cypress': '^15.8.2',
    '@testing-library/cypress': '^10.0.2',
    '@cypress/webpack-preprocessor': '^6.0.2',
    '@cypress/grep': '^5.0.1',
    'ts-loader': '^9.5.1',
    'webpack': '^5.97.0',
    'allure-cypress': '^3.0.0',
    'allure-commandline': '^2.27.0',
    // NextSpark Testing (pinned to CLI version for a coherent install)
    '@nextsparkjs/testing': nsVersion,
  }

  for (const [name, version] of Object.entries(devDepsToAdd)) {
    // Always (re)pin our packages to the CLI version for a coherent install —
    // same local-reference exception as the dependencies loop above (#130).
    if (name.startsWith('@nextsparkjs/')) {
      if (!isLocalPackageRef(packageJson.devDependencies[name])) {
        packageJson.devDependencies[name] = version
      }
    } else if (!packageJson.devDependencies[name]) {
      packageJson.devDependencies[name] = version
    }
  }

  // One React in the workspace: react-native bundles a renderer for exactly VERSIONS.REACT and fails with
  // "Incompatible React versions" on any other, so the mobile app pins it and the web app takes the same (#286).
  if (isMonorepoProject(config)) {
    packageJson.dependencies['react'] = VERSIONS.REACT
    packageJson.dependencies['react-dom'] = VERSIONS.REACT
  }

  // What the project template's source imports (it ships no package.json of its own). Last, so an existing
  // entry and core's vetted floors above (next, better-auth, ...) win over a template's range.
  for (const field of ['dependencies', 'devDependencies'] as const) {
    for (const [name, version] of Object.entries(templateDependencies[field] ?? {})) {
      packageJson[field]![name] ??= version
    }
  }

  await fs.writeJson(packageJsonPath, packageJson, { spaces: 2 })
}

/**
 * Generate complete project based on wizard configuration
 * Supports both flat (web-only) and monorepo (web+mobile) structures.
 *
 * `signInProvider` defaults to postponed (local-only) — callers that skip
 * the interactive production sign-in prompt (`--yes`, quick mode, presets)
 * rely on that default rather than passing their own.
 */
/**
 * The project's nextspark.config.ts. Billing left unchecked writes `features: { billing: false }`, so the generated
 * host leaves the payment routes and pages out (core #425); with billing on the file sets no flag.
 */
export function nextsparkConfigSource({ plugins, template, version, billing }: { plugins: readonly string[]; template: string; version: string; billing: boolean }): string {
  // not api/: Vercel builds a root api/ as functions of its own, and that can break the whole deployment (#798)
  const apiDir = "  // your Route Handlers: routes/<path>/route.ts is served at /api/<path>. Not api/, which Vercel builds as functions of its own\n  apiDir: 'routes',\n"
  const features = billing ? '' : '  features: { billing: false },\n'
  // the blog's archive is its home (#725): `/posts` has its canonical there, so the sitemap does not list it, nor the `noindex` pages under `/posts/page/`
  const sitemap = template === 'blog' ? "  sitemap: { exclude: ['/posts', '/posts/page/*'] },\n" : ''
  return `import { defineConfig } from '@nextsparkjs/core/lib/config'\n\nexport default defineConfig({\n  plugins: ${JSON.stringify(plugins)},\n${apiDir}${features}${sitemap}  // the template and the version this project was created with: a record, nothing reads it and update-core leaves it as it is\n  template: { name: ${JSON.stringify(template)}, version: ${JSON.stringify(version)} },\n})\n`
}

export interface ProjectGenerationResult {
  proxyFile: ProxyFileResult | null
}

export async function generateProject(
  config: WizardConfig,
  signInProvider: ProductionSignInResult = getDefaultProductionSignIn(),
  projectTemplate = 'starter',
  plugins: readonly string[] = [],
): Promise<ProjectGenerationResult> {
  const projectDir = process.cwd()
  let proxyFile: ProxyFileResult | null = null

  // IMPORTANT: Cache templates directory BEFORE changing directories
  // This ensures we can find templates even after chdir for monorepo
  const templatesDir = getTemplatesDir(projectDir)
  cachedTemplatesDir = templatesDir

  // Determine the web directory based on project type
  const webDir = getWebDir(projectDir, config)

  // For monorepo projects, create the root structure first
  if (isMonorepoProject(config)) {
    await generateMonorepoStructure(projectDir, config)
  }

  // Change to web directory for web-specific generation (monorepo only)
  const originalCwd = process.cwd()
  if (isMonorepoProject(config)) {
    process.chdir(webDir)
  }

  try {
    // 1. Copy core project files
    proxyFile = await copyProjectFiles(config)

    // 1.05 In a monorepo, dependencies are hoisted to the repo root, so
    // Turbopack's root must point at the parent (repo root) — otherwise the
    // build fails with "couldn't find next/package.json" because the hoisted
    // node_modules live outside web/.
    if (isMonorepoProject(config)) {
      await patchTurbopackRootForMonorepo()
    }

    // 2. Extract the selected project template once into the project root.
    await copyStarterTheme(config, templatesDir, projectTemplate)
    await fs.ensureDir(path.join(process.cwd(), 'plugins'))
    await fs.writeFile(
      path.join(process.cwd(), 'nextspark.config.ts'),
      nextsparkConfigSource({ plugins, template: projectTemplate, version: getNextSparkVersion(), billing: config.features.billing }),
      'utf-8'
    )

    // 3. Take out the bundled content features that were not chosen, and copy the chosen ones the template lacks
    await pruneUnselectedContentFeatures(config, projectTemplate)
    await copyContentFeatures(config, templatesDir, projectTemplate)

    // 3.1 The mobile samples whose entity this web project does not have keep hand-written types
    if (isMonorepoProject(config)) {
      await reconcileMobileSampleEntities(originalCwd, process.cwd())
    }

    // 4. Update theme configuration files
    await updateThemeConfig(config)
    await updateDevConfig(config)
    await updateAppConfig(config)
    await updateBillingConfig(config)
    await updateRolesConfig(config)

    // 5. Update migrations
    await updateMigrations(config)

    // 6. Update test files (replace starter path with project slug)
    await updateTestFiles(config)

    // 7. Update additional configs
    await updatePermissionsConfig(config)
    await updateEntityPermissions(config)  // Uncomment entity permissions based on content features
    await updateDashboardConfig(config)

    // 8. Update Phase 3 configs (auth, dashboard UI, dev tools)
    await updateAuthConfig(config)
    await updateDashboardUIConfig(config)
    await updateDevToolsConfig(config)

    // 9. Process i18n files
    await processI18n(config)

    // 10. Update project files
    await updatePackageJson(config, await readTemplateDependencies(templatesDir, projectTemplate))
    if (!isMonorepoProject(config)) {
      // Only update root gitignore for flat projects
      // Monorepo has its own root gitignore created by generateMonorepoStructure
      await writeGitignore(process.cwd())
    }
    await generateEnvExample(config)
    if (!isMonorepoProject(config)) {
      // Only update root README for flat projects
      // Monorepo has its own root README created by generateMonorepoStructure
      await updateReadme(config)
    }

    // 11. Setup environment for immediate use
    await copyEnvExampleToEnv()
    // 11.1 Write the production sign-in provider values (if any) into .env
    // only — never .env.example — and mark the project local-only when
    // the step was postponed (#202).
    await writeProductionSignInEnv(process.cwd(), signInProvider)
    // Note: Registries are built after pnpm install in wizard/index.ts
  } finally {
    // Restore original directory
    if (isMonorepoProject(config)) {
      process.chdir(originalCwd)
    }
    // Clear cache
    cachedTemplatesDir = null
  }

  return { proxyFile }
}
