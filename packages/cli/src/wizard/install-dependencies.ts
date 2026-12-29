import { execSync } from 'child_process'

/**
 * Install the generated project's dependencies from its root.
 *
 * `--no-frozen-lockfile`: pnpm freezes the lockfile whenever CI is set, and
 * generating the project has just rewritten package.json, so a frozen install
 * stops at ERR_PNPM_OUTDATED_LOCKFILE. It does not resolve again what the
 * lockfile already holds: whether another pnpm can install the project later
 * depends on the release-age policy create-nextspark-app writes into
 * pnpm-workspace.yaml, and on the pnpm that created it.
 *
 * pnpm's exit code alone decides whether the install finished. pnpm writes
 * node_modules before it fails, so a project whose node_modules exists can
 * still be missing most of its dependencies.
 *
 * @throws when pnpm exits with anything but 0
 */
export function installProjectDependencies(projectRoot: string): void {
  try {
    execSync('pnpm install --no-frozen-lockfile', {
      cwd: projectRoot,
      stdio: 'inherit',
    })
  } catch (error) {
    const status = (error as { status?: number | null }).status ?? 'unknown'
    throw new Error(`pnpm install exited with code ${status}; its output above says why.`)
  }
}
