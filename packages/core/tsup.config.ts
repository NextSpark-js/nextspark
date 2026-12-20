import { defineConfig } from 'tsup'
import { cp, readFile, writeFile, readdir, stat, mkdir } from 'fs/promises'
import { join, resolve, dirname } from 'path'
import { glob } from 'glob'
import { existsSync } from 'fs'
import { build as esbuild, transform } from 'esbuild'

/**
 * Safe copy that ensures parent directories exist
 */
async function safeCopy(src: string, dest: string, options?: { recursive?: boolean }): Promise<void> {
  // Ensure parent directory exists
  const parentDir = dirname(dest)
  await mkdir(parentDir, { recursive: true }).catch(() => {})

  // Copy the file/directory
  await cp(src, dest, options)
}

/**
 * Fix ESM imports by adding .js extensions to relative imports
 * Required because bundle: false doesn't add extensions, but ESM requires them
 *
 * If the import points to a directory (with index.js), appends /index.js
 * If the import points to a file, appends .js
 */
async function fixEsmImports(dir: string): Promise<void> {
  const entries = await readdir(dir)

  for (const entry of entries) {
    const fullPath = join(dir, entry)
    const stats = await stat(fullPath)

    if (stats.isDirectory()) {
      await fixEsmImports(fullPath)
    } else if (entry.endsWith('.js')) {
      let content = await readFile(fullPath, 'utf-8')
      const fileDir = dirname(fullPath)

      // Fix relative imports: from "./foo" or from '../foo' -> add .js or /index.js
      // Match: from "./path" or from '../path' (without extension)
      // Don't match: from "./path.js" or from "package"
      content = content.replace(
        /(from\s+['"])(\.\.?\/[^'"]+?)(['"])/g,
        (match, prefix, path, suffix) => {
          // Skip if already has extension
          if (/\.(js|json|css|cjs|mjs)$/.test(path)) {
            return match
          }

          // Resolve the path to check if it's a directory
          const resolvedPath = resolve(fileDir, path)

          // Check if it's a directory with index.js
          if (existsSync(resolvedPath) && existsSync(join(resolvedPath, 'index.js'))) {
            return `${prefix}${path}/index.js${suffix}`
          }

          // Otherwise append .js
          return `${prefix}${path}.js${suffix}`
        }
      )

      // Also fix dynamic imports: import("./foo") -> import("./foo.js")
      content = content.replace(
        /(import\s*\(\s*['"])(\.\.?\/[^'"]+?)(['"]\s*\))/g,
        (match, prefix, path, suffix) => {
          if (/\.(js|json|css|cjs|mjs)$/.test(path)) {
            return match
          }

          // Resolve the path to check if it's a directory
          const resolvedPath = resolve(fileDir, path)

          // Check if it's a directory with index.js
          if (existsSync(resolvedPath) && existsSync(join(resolvedPath, 'index.js'))) {
            return `${prefix}${path}/index.js${suffix}`
          }

          return `${prefix}${path}.js${suffix}`
        }
      )

      await writeFile(fullPath, content)
    }
  }
}

/**
 * Inline @nextsparkjs/ui imports in dist files.
 *
 * Since bundle: false leaves `export { X } from '@nextsparkjs/ui'` as bare
 * re-exports, Tailwind v4 can't discover their CSS classes in npm projects
 * (where @nextsparkjs/ui is a transitive dep not scanned by @source).
 *
 * This post-build step uses esbuild to re-bundle only those files,
 * inlining the @nextsparkjs/ui code so the Tailwind classes live in core's dist.
 */
async function inlineUiPackage(distDir: string): Promise<void> {
  const uiFiles: string[] = []

  async function findUiImports(dir: string): Promise<void> {
    const entries = await readdir(dir)
    for (const entry of entries) {
      const fullPath = join(dir, entry)
      const stats = await stat(fullPath)
      if (stats.isDirectory()) {
        await findUiImports(fullPath)
      } else if (entry.endsWith('.js')) {
        const content = await readFile(fullPath, 'utf-8')
        if (content.includes('"@nextsparkjs/ui"') || content.includes("'@nextsparkjs/ui'")) {
          uiFiles.push(fullPath)
        }
      }
    }
  }

  await findUiImports(distDir)

  if (uiFiles.length === 0) return

  console.log(`🔗 Inlining @nextsparkjs/ui in ${uiFiles.length} files...`)

  let inlinedCount = 0
  let failedFiles: string[] = []

  for (const file of uiFiles) {
    try {
      await esbuild({
        entryPoints: [file],
        outfile: file,
        bundle: true,
        format: 'esm',
        allowOverwrite: true,
        jsx: 'automatic',
        jsxImportSource: 'react',
        // Only inline @nextsparkjs/ui - keep everything else external
        external: ['react', 'react/jsx-runtime', 'react-dom', '@radix-ui/*', 'class-variance-authority', 'clsx', 'tailwind-merge', 'lucide-react'],
        // Always add "use client" - inlined @nextsparkjs/ui code contains React hooks
        // (createContext, useContext, etc.) which require a client boundary
        banner: { js: '"use client";' },
      })

      // Verify the file no longer contains bare @nextsparkjs/ui imports
      const result = await readFile(file, 'utf-8')
      if (result.includes('from "@nextsparkjs/ui"') || result.includes("from '@nextsparkjs/ui'")) {
        console.log(`  ⚠️  ${file} still contains @nextsparkjs/ui import after inlining`)
        failedFiles.push(file)
      } else {
        inlinedCount++
      }
    } catch (err) {
      console.log(`  ❌ Failed to inline ${file}: ${err}`)
      failedFiles.push(file)
    }
  }

  if (failedFiles.length > 0) {
    console.log(`⚠️  Failed to inline ${failedFiles.length}/${uiFiles.length} files:`)
    failedFiles.forEach(f => console.log(`    - ${f}`))
    throw new Error(`inlineUiPackage: ${failedFiles.length} files failed to inline. Tailwind v4 will not discover their CSS classes.`)
  }

  console.log(`✅ Inlined @nextsparkjs/ui in ${inlinedCount} files`)
}

/**
 * Transpile the route modules (#203) under src/routes one file at a time.
 *
 * Without an output format, esbuild keeps every `export const` where it is; with
 * one, as tsup builds, it moves all exports into one `export { }` clause. The
 * facade emitter reads a route's segment config (`export const dynamic = ...`)
 * from dist when a project installs core, and only takes it as `export const`.
 * tsup can't take these files as entries either: it globs its entry list again,
 * and route paths hold glob syntax: (group), [param], [...slug].
 */
async function buildRouteModules(srcDir: string, distDir: string): Promise<void> {
  // presets.ts is data the registry build reads as text (copied below), not a module
  // dot: the OAuth discovery routes live under `.well-known/` (#541)
  const files = await glob('**/*.{ts,tsx}', { cwd: srcDir, dot: true, ignore: ['**/*.test.ts', '**/*.test.tsx', '**/*.d.ts', '**/presets.ts'] })
  for (const file of files) {
    const source = await readFile(join(srcDir, file), 'utf-8')
    const { code } = await transform(source, {
      loader: file.endsWith('.tsx') ? 'tsx' : 'ts',
      jsx: 'automatic',
      jsxImportSource: 'react',
      target: 'es2022',
      sourcefile: file,
    })
    const out = join(distDir, file.replace(/\.tsx?$/, '.js'))
    await mkdir(dirname(out), { recursive: true })
    await writeFile(out, code)
  }
  console.log(`✅ Built ${files.length} route modules`)

  // The API explorer's presets.ts and docs.md stay beside the route they document, verbatim: the registry
  // build of a project that installs core reads them from dist/routes/api.
  const data = await glob('**/{presets.ts,docs.md}', { cwd: srcDir })
  for (const file of data) {
    await safeCopy(join(srcDir, file), join(distDir, file))
  }
  console.log(`✅ Copied ${data.length} API docs and presets`)
}

// Normalize paths to forward slashes (Windows compatibility)
const normalizePathSeparators = (paths: string[]): string[] =>
  paths.map(p => p.replace(/\\/g, '/'))

export default defineConfig({
  // Use glob to get all source files - preserves module structure
  // Note: glob on Windows returns backslashes, but tsup expects forward slashes
  entry: normalizePathSeparators(await glob('src/**/*.{ts,tsx}', {
    ignore: [
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.spec.tsx',
      // Exclude files with duplicate names (prefer .tsx)
      'src/lib/user-data-client.ts',
      // Jest test helpers (not needed at runtime)
      'src/testing/**',
      // Route modules: built by buildRouteModules in onSuccess
      'src/routes/**',
    ],
  })),

  // Output format
  format: ['esm'],

  // ES2022, not tsup's default (node16): the browser bundle of a project is built from this output, and node16 rewrote
  // `?.` and `??` into longer code that every route downloaded (#568). Node 22 and the browsers Next.js 16
  // supports run ES2022 as written. buildRouteModules below takes the same target.
  target: 'es2022',

  // Disable DTS for now (causes memory issues with large codebases)
  // Using ambient declarations in consuming projects instead
  dts: false,

  // Source maps for debugging
  sourcemap: false,

  // Clean dist before build
  clean: true,

  // NO bundling - transpile only, preserves module structure
  // This approach keeps relative imports intact
  bundle: false,

  // Keep registry imports external - they will be resolved by the consuming project
  external: [/^@nextspark\/registries\/.*/],

  // Use tsconfig for path resolution
  tsconfig: './tsconfig.build.json',

  // Configure esbuild for automatic JSX transform (React 17+)
  // This avoids "React is not defined" errors
  esbuildOptions(options) {
    options.jsx = 'automatic'
    options.jsxImportSource = 'react'
  },

  // Copy non-compiled assets after build and fix ESM imports
  async onSuccess() {
    const distDir = join(process.cwd(), 'dist')

    await buildRouteModules(join(process.cwd(), 'src/routes'), join(distDir, 'routes'))

    // Fix ESM imports by adding .js extensions
    console.log('🔧 Fixing ESM imports...')
    await fixEsmImports(distDir)
    console.log('✅ ESM imports fixed')

    // Inline @nextsparkjs/ui code so Tailwind v4 can discover CSS classes in npm projects
    await inlineUiPackage(distDir)

    // Each core route's API docs and presets stay next to its module, as source: the registry
    // build reads docs.md and parses presets.ts as text (the transpiled presets.js is no use to it)
    const apiDocs = await glob('api/**/{docs.md,presets.ts}', { cwd: join(process.cwd(), 'src/routes') })
    for (const file of apiDocs) {
      await safeCopy(join(process.cwd(), 'src/routes', file), join(distDir, 'routes', file))
    }
    console.log(`✅ Copied ${apiDocs.length} route docs and presets`)

    // Route manifest (#203): the list of core routes `nextspark prepare` emits facades for
    for (const manifest of ['manifest.json', 'variants.json']) {
      await safeCopy(join(process.cwd(), 'src/routes', manifest), join(distDir, 'routes', manifest))
    }

    // Copy messages/ directory
    await cp(
      join(process.cwd(), 'src/messages'),
      join(distDir, 'messages'),
      { recursive: true }
    ).catch(() => console.log('No messages directory to copy'))

    // Copy entity messages directories dynamically (for all core entities)
    // This auto-discovers all entities with messages folders, eliminating manual updates
    const entitiesDir = join(process.cwd(), 'src/entities')
    if (existsSync(entitiesDir)) {
      const entityDirs = await readdir(entitiesDir, { withFileTypes: true })
        .then(entries => entries.filter(e => e.isDirectory()).map(e => e.name))
        .catch(() => [])

      let copiedCount = 0
      for (const entityName of entityDirs) {
        const entityMessagesPath = join(entitiesDir, entityName, 'messages')
        if (existsSync(entityMessagesPath)) {
          const destPath = join(distDir, 'entities', entityName, 'messages')
          try {
            // Ensure parent directory exists before copying
            await mkdir(dirname(destPath), { recursive: true })
            await cp(entityMessagesPath, destPath, { recursive: true })
            copiedCount++
            console.log(`  📦 Copied ${entityName}/messages/`)
          } catch (err) {
            console.log(`  ⚠️ Failed to copy ${entityName}/messages/:`, err)
          }
        }
      }
      console.log(`✅ Copied messages for ${copiedCount}/${entityDirs.length} core entities`)
    }

    // Copy presets/ directory
    await cp(
      join(process.cwd(), 'presets'),
      join(distDir, 'presets'),
      { recursive: true }
    ).catch(() => console.log('No presets directory to copy'))

    // Copy templates/ directory
    await cp(
      join(process.cwd(), 'templates'),
      join(distDir, 'templates'),
      { recursive: true }
    ).catch(() => console.log('No templates directory to copy'))

    // Copy bin/ directory
    await cp(
      join(process.cwd(), 'bin'),
      join(distDir, 'bin'),
      { recursive: true }
    ).catch(() => console.log('No bin directory to copy'))

    // Copy migrations/ directory
    await cp(
      join(process.cwd(), 'migrations'),
      join(distDir, 'migrations'),
      { recursive: true }
    ).catch(() => console.log('No migrations directory to copy'))

    // Copy config/ directory
    await cp(
      join(process.cwd(), 'config'),
      join(distDir, 'config'),
      { recursive: true }
    ).catch(() => console.log('No config directory to copy'))

    // Copy registry type declarations
    await cp(
      join(process.cwd(), 'src', 'nextspark-registries.d.ts'),
      join(distDir, 'nextspark-registries.d.ts')
    ).catch(() => console.log('No registry declarations to copy'))

    // Copy entity type declarations (for npm mode without DTS)
    await cp(
      join(process.cwd(), 'nextspark-entities.d.ts'),
      join(distDir, 'nextspark-entities.d.ts')
    ).catch(() => console.log('No entity declarations to copy'))

    // Create declaration files for core entities (workaround for DTS disabled)
    // Using 'any' for EntityConfig since the full type is very complex and
    // proper typing would require DTS generation which is disabled for performance
    const coreEntitiesDts = `
// Auto-generated declaration file for patterns entity config
// Used when DTS generation is disabled in core package

// EntityConfig is complex - using permissive typing for npm mode compatibility
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const patternsEntityConfig: any
`
    // Ensure directory exists and write declaration file
    await mkdir(join(distDir, 'entities', 'patterns'), { recursive: true })
    await writeFile(join(distDir, 'entities', 'patterns', 'patterns.config.d.ts'), coreEntitiesDts.trim())
    console.log('✅ Created patterns entity declaration file')

    console.log('✅ Assets copied successfully')
  },
})
