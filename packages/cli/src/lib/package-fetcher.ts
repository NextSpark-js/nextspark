import { execFileSync } from 'child_process'
import { mkdtempSync, readdirSync, rmSync, existsSync, readFileSync, copyFileSync } from 'fs'
import { tmpdir } from 'os'
import { join, isAbsolute } from 'path'
import * as tar from 'tar'
import type { NextSparkPackageJson, FetchResult } from '../types/nextspark-package.js'
import { packageManagerCommand } from '../utils/package-manager.js'

export async function fetchPackage(
  packageSpec: string,
  version?: string
): Promise<FetchResult> {
  if (typeof packageSpec !== 'string' || packageSpec.trim() === '') {
    throw new Error('Package spec is required.')
  }

  // Detectar si es path local
  if (packageSpec.endsWith('.tgz') || packageSpec.startsWith('./') || packageSpec.startsWith('/') || isAbsolute(packageSpec)) {
    return fetchLocalPackage(packageSpec)
  }

  return fetchNpmPackage(packageSpec, version)
}

async function fetchLocalPackage(filePath: string): Promise<FetchResult> {
  const absolutePath = isAbsolute(filePath)
    ? filePath
    : join(process.cwd(), filePath)

  if (!existsSync(absolutePath)) {
    throw new Error(`Local package not found: ${absolutePath}`)
  }

  const tempDir = mkdtempSync(join(tmpdir(), 'nextspark-add-'))

  try {
    // Copiar .tgz a temp y extraer
    const tgzPath = join(tempDir, 'package.tgz')
    copyFileSync(absolutePath, tgzPath)

    await tar.x({
      file: tgzPath,
      cwd: tempDir,
    })

    const extractedPath = join(tempDir, 'package')
    const packageJson = JSON.parse(
      readFileSync(join(extractedPath, 'package.json'), 'utf-8')
    )

    return {
      packageJson,
      extractedPath,
      cleanup: () => rmSync(tempDir, { recursive: true, force: true })
    }
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true })
    throw error
  }
}

/**
 * An npm package name, optionally scoped, with an optional version, range or tag after `@`. It reaches `npm pack` as one
 * argument, never through a shell, and it can come from another plugin's `requiredPlugins`, so nothing else is accepted:
 * no leading `-` (an npm option), no spaces, quotes, `;`, `|`, `$` or other shell characters, no URL or path.
 */
const NPM_SPEC = /^(@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*(@[A-Za-z0-9._~^<>=*+-]+)?$/

export function assertNpmSpec(spec: string): void {
  if (spec.length > 214 + 64 || !NPM_SPEC.test(spec)) {
    throw new Error(`Invalid package spec ${JSON.stringify(spec)}: expected an npm package name, optionally with @<version>, a .tgz or a local path.`)
  }
}

async function fetchNpmPackage(
  packageName: string,
  version?: string
): Promise<FetchResult> {
  const spec = version ? `${packageName}@${version}` : packageName
  assertNpmSpec(spec)
  const tempDir = mkdtempSync(join(tmpdir(), 'nextspark-add-'))

  try {
    console.log(`  Downloading ${spec}...`)

    // npm pack downloads the .tgz without installing it; the arguments go as a list, not through a shell (on Windows,
    // where npm is a .cmd shim, packageManagerCommand quotes each one for cmd.exe)
    const npm = packageManagerCommand('npm', ['pack', spec, '--pack-destination', tempDir])
    execFileSync(npm.command, npm.args, {
      stdio: 'pipe',
      encoding: 'utf-8',
      shell: npm.shell,
      windowsHide: npm.windowsHide,
    })

    const tgzFile = readdirSync(tempDir).find(f => f.endsWith('.tgz'))
    if (!tgzFile) {
      throw new Error(`Failed to download package: ${spec}`)
    }

    await tar.x({
      file: join(tempDir, tgzFile),
      cwd: tempDir,
    })

    const extractedPath = join(tempDir, 'package')

    if (!existsSync(extractedPath)) {
      throw new Error(`Package extraction failed for: ${spec}`)
    }

    const packageJson = JSON.parse(
      readFileSync(join(extractedPath, 'package.json'), 'utf-8')
    )

    return {
      packageJson,
      extractedPath,
      cleanup: () => rmSync(tempDir, { recursive: true, force: true })
    }
  } catch (error) {
    rmSync(tempDir, { recursive: true, force: true })

    // npm's output stays captured and is never printed or passed on in the
    // error: it can carry the registry URL with its credentials. It is only
    // read to tell a missing package or a network failure from anything else.
    if (isSubprocessError(error)) {
      const output = `${error.stderr ?? ''}\n${error.stdout ?? ''}`
      if (version && /ETARGET|No match(ing)?( version)? found|No matching version/i.test(output)) {
        throw new Error(`Version ${version} of ${packageName} was not found on npm. It may not be published yet; pass -v <version> of a published release, or the path to a .tgz.`)
      }
      if (/\b404\b|not found/i.test(output)) {
        throw new Error(`Package not found: ${spec}. Verify the package name exists on npm.`)
      }
      if (/ENETUNREACH|ENOTFOUND|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN/.test(output)) {
        throw new Error(`Network error. Check your internet connection.`)
      }
      throw new Error(`npm pack ${spec} exited with code ${error.status ?? 'unknown'}. Run it yourself to see npm's output.`)
    }
    throw error
  }
}

/** A failed execFileSync, which carries the exit status and the output it captured. */
function isSubprocessError(error: unknown): error is Error & { status?: number | null; stderr?: string; stdout?: string } {
  return error instanceof Error && 'status' in error
}
