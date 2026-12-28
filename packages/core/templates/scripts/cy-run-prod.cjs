#!/usr/bin/env node
/**
 * Cypress Production Runner
 *
 * Runs Cypress tests against a production build instead of dev server.
 * This is more stable for heavy test runs since there's no webpack compilation overhead.
 *
 * Usage:
 *   pnpm cy:run:prod                    # Run all tests against production build
 *   pnpm cy:run:prod --spec "**\/tasks*.cy.ts"  # Run specific spec
 *   pnpm cy:run:prod --headed           # Run with browser visible
 *   pnpm cy:run:prod --env grepTags=@smoke  # Run smoke tests
 *
 * What this script does:
 *   1. Kills any process on port 3000
 *   2. Runs `pnpm build` to create production build
 *   3. Starts `pnpm start` in background
 *   4. Waits for server to be healthy (GET /)
 *   5. Runs Cypress with passed arguments
 *   6. Cleans up server process
 *   7. Returns Cypress exit code
 */

const { spawn, spawnSync, execSync } = require('child_process')
const path = require('path')
const fs = require('fs')
const http = require('http')

// Configuration
const PORT = Number(process.env.PORT) || 3000 // `pnpm start` reads the same variable
const HEALTH_CHECK_URL = `http://localhost:${PORT}/`
const HEALTH_CHECK_TIMEOUT = 60000 // 60 seconds max wait for server
const HEALTH_CHECK_INTERVAL = 1000 // Check every 1 second

// Get arguments after script name
const args = process.argv.slice(2)

/**
 * How to start pnpm: directly, except on Windows, where it is a .cmd shim that
 * only a shell starts, so every argument is quoted for cmd.exe and one it
 * cannot quote safely is refused (#450); windowsHide keeps it from opening a
 * console window when the caller has none. A copy of
 * node_modules/@nextsparkjs/core/scripts/utils/package-manager.mjs.
 */
function packageManagerCommand(command, args, platform = process.platform) {
  if (platform !== 'win32') return { command, args, shell: false, windowsHide: true }
  const quoted = args.map((arg) => {
    if (/["%\r\n]/.test(arg)) {
      throw new Error(`Cannot pass ${JSON.stringify(arg)} to ${command} on Windows: cmd.exe cannot quote " or % or a line break safely`)
    }
    // A backslash right before the closing quote would escape it for the program's own parser
    return `"${arg.replace(/(\\+)$/, '$1$1')}"`
  })
  return { command: [command, ...quoted].join(' '), args: [], shell: true, windowsHide: true }
}

function spawnPnpm(spawner, pnpmArgs, options, platform = process.platform) {
  const pnpm = packageManagerCommand('pnpm', pnpmArgs, platform)
  return spawner(pnpm.command, pnpm.args, { ...options, shell: pnpm.shell, windowsHide: pnpm.windowsHide })
}

// Resolve the root-first project's Cypress configuration.
function findCypressConfig() {
  const configPath = path.join(process.cwd(), 'tests', 'cypress.config.ts')
  if (fs.existsSync(configPath)) return configPath
  console.error('Error: tests/cypress.config.ts not found in the project root')
  process.exit(1)
}

// Kill process on port
function killPort(port) {
  console.log(`\n[cy:run:prod] Killing any process on port ${port}...`)
  try {
    if (process.platform === 'win32') {
      execSync(`netstat -ano | findstr :${port} | findstr LISTENING`, { encoding: 'utf-8' })
        .split('\n')
        .forEach((line) => {
          const pid = line.trim().split(/\s+/).pop()
          if (pid && /^\d+$/.test(pid)) {
            try {
              if (Number(pid) === process.pid) return
              execSync(`taskkill /PID ${pid} /F`, { stdio: 'ignore' })
            } catch {
              // Process might already be dead
            }
          }
        })
    } else {
      // Never this process: a socket of its own on the port (the health check's) lists it too,
      // and killing it ended the run with 137 instead of Cypress's exit code (#466)
      // Only the listener: a client connected to the port (a browser on localhost) is not ours to kill
      const pids = execSync(`lsof -ti tcp:${port} -sTCP:LISTEN || true`, { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] })
        .split('\n')
        .filter((pid) => /^\d+$/.test(pid) && Number(pid) !== process.pid)
      for (const pid of pids) {
        try {
          process.kill(Number(pid), 'SIGKILL')
        } catch {
          // Process might already be dead
        }
      }
    }
    console.log(`[cy:run:prod] Port ${port} cleared`)
  } catch {
    // No process on port, that's fine
    console.log(`[cy:run:prod] Port ${port} was already free`)
  }
}

// Run production build
function runBuild() {
  console.log('\n[cy:run:prod] Building production bundle...')
  const result = spawnPnpm(spawnSync, ['build'], {
    stdio: 'inherit',
    cwd: process.cwd(),
  })

  if (result.status !== 0) {
    console.error('[cy:run:prod] Build failed!')
    process.exit(result.status || 1)
  }
  console.log('[cy:run:prod] Build completed successfully')
}

// Start production server
function startServer() {
  console.log('\n[cy:run:prod] Starting production server...')
  const server = spawnPnpm(spawn, ['start'], {
    stdio: 'pipe',
    cwd: process.cwd(),
    detached: false,
    // A local run connects as the owner of the database: a production server does not start then without this (security.requireRls)
    env: { NEXTSPARK_ALLOW_RLS_BYPASS: 'true', ...process.env },
  })

  server.stdout.on('data', (data) => {
    const output = data.toString()
    // Only log important messages, not every line
    if (output.includes('Ready') || output.includes('started') || output.includes('Error')) {
      console.log(`[server] ${output.trim()}`)
    }
  })

  server.stderr.on('data', (data) => {
    console.error(`[server:err] ${data.toString().trim()}`)
  })

  return server
}

// Health check - wait for server to respond
function waitForServer() {
  return new Promise((resolve, reject) => {
    const startTime = Date.now()

    const check = () => {
      const elapsed = Date.now() - startTime
      if (elapsed > HEALTH_CHECK_TIMEOUT) {
        reject(new Error(`Server did not start within ${HEALTH_CHECK_TIMEOUT / 1000}s`))
        return
      }

      // agent: false closes the connection after the response, so it holds no socket on the port
      const req = http.get(HEALTH_CHECK_URL, { agent: false }, (res) => {
        // Any response means server is up (even 3xx redirects)
        if (res.statusCode >= 200 && res.statusCode < 500) {
          console.log(`[cy:run:prod] Server is ready (status: ${res.statusCode})`)
          resolve()
        } else {
          setTimeout(check, HEALTH_CHECK_INTERVAL)
        }
      })

      req.on('error', () => {
        // Server not ready yet
        process.stdout.write('.')
        setTimeout(check, HEALTH_CHECK_INTERVAL)
      })

      req.setTimeout(2000, () => {
        req.destroy()
        setTimeout(check, HEALTH_CHECK_INTERVAL)
      })
    }

    console.log('[cy:run:prod] Waiting for server to be ready...')
    check()
  })
}

// Run Cypress tests
function runCypress(configFile) {
  const cypressArgs = ['cypress', 'run', '--config-file', configFile, ...args]

  console.log(`\n[cy:run:prod] Running: pnpm exec ${cypressArgs.join(' ')}`)

  const result = spawnPnpm(spawnSync, ['exec', ...cypressArgs], {
    stdio: 'inherit',
    cwd: process.cwd(),
    // the specs for development-only screens (DevKeyring) read it from Cypress.env('PRODUCTION_BUILD')
    env: { ...process.env, CYPRESS_PRODUCTION_BUILD: 'true' },
  })

  // A Cypress that died on a signal has no status: that is a failure, not a pass
  return result.status ?? 1
}

// Cleanup function
function cleanup(server) {
  console.log('\n[cy:run:prod] Cleaning up...')

  if (server) {
    try {
      // Kill the server process tree
      if (process.platform === 'win32') {
        execSync(`taskkill /PID ${server.pid} /T /F`, { stdio: 'ignore' })
      } else {
        // Kill process group
        try {
          process.kill(-server.pid, 'SIGKILL')
        } catch {
          // If process group kill fails, try direct kill
          try {
            server.kill('SIGKILL')
          } catch {
            // Process might already be dead
          }
        }
      }
    } catch {
      // Process might already be dead
    }
  }

  // Double-check port is free
  killPort(PORT)
  console.log('[cy:run:prod] Cleanup complete')
}

// Main execution
async function main() {
  let server = null
  let exitCode = 1

  try {
    // Step 1: Find config
    const configFile = findCypressConfig()
    console.log(`[cy:run:prod] Using config: ${configFile}`)

    // Step 2: Kill port
    killPort(PORT)

    // Step 3: Build
    runBuild()

    // Step 4: Start server
    server = startServer()

    // Step 5: Wait for server
    await waitForServer()

    // Step 6: Run Cypress
    exitCode = runCypress(configFile)
  } catch (error) {
    console.error(`\n[cy:run:prod] Error: ${error.message}`)
    exitCode = 1
  } finally {
    // Step 7: Cleanup
    cleanup(server)
  }

  process.exit(exitCode)
}

// Required by core's tests: hand over the helper, run nothing
if (require.main !== module) {
  module.exports = { packageManagerCommand, spawnPnpm, killPort }
} else {
  // Handle signals
  process.on('SIGINT', () => {
    console.log('\n[cy:run:prod] Interrupted, cleaning up...')
    killPort(PORT)
    process.exit(130)
  })

  process.on('SIGTERM', () => {
    console.log('\n[cy:run:prod] Terminated, cleaning up...')
    killPort(PORT)
    process.exit(143)
  })

  // Run
  main()
}
