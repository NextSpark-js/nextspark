/**
 * #660: Next.js reads and keeps up to `experimental.proxyClientMaxBodySize` (10 MB by default) of every request body that goes
 * through the proxy, so a file the media config allows above 10 MB reached the upload route cut. The template sets the limit
 * to the biggest file the media config allows plus 1 MB for the rest of the multipart body.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..')

/** The proxy body limit of the template's next.config.mjs in a project whose config/app.config.ts is `appConfig` (null: none). */
async function limit(appConfig: string | null, { jiti = true }: { jiti?: boolean } = {}) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nextspark-next-config-body-')))
  try {
    const copy = path.join(root, 'next.config.mjs')
    fs.copyFileSync(path.join(REPO, 'packages/core/templates/next.config.mjs'), copy)
    if (appConfig !== null) {
      fs.mkdirSync(path.join(root, 'config'))
      fs.writeFileSync(path.join(root, 'config', 'app.config.ts'), appConfig)
    }
    fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true })
    fs.symlinkSync(fs.realpathSync(path.join(REPO, 'apps/dev/node_modules/next-intl')), path.join(root, 'node_modules', 'next-intl'), 'dir')
    if (jiti) fs.symlinkSync(fs.realpathSync(path.join(REPO, 'packages/core/node_modules/jiti')), path.join(root, 'node_modules', 'jiti'), 'dir')
    const { default: config } = await import(pathToFileURL(copy).href)
    return config.experimental.proxyClientMaxBodySize as string
  } finally {
    fs.rmSync(root, { recursive: true, force: true })
  }
}

const configWith = (media: string) => `export const APP_CONFIG_OVERRIDES = {\n  media: { ${media} },\n}\n\nexport default APP_CONFIG_OVERRIDES\n`

test('a video allowed 50 MB raises the limit to 51 MB', async () => {
  assert.equal(await limit(configWith('maxSizeMB: 10, maxSizeVideoMB: 50')), '51mb')
})

test('the biggest of the three limits counts, a fraction rounds up', async () => {
  assert.equal(await limit(configWith('maxSizeImageMB: 30, maxSizeVideoMB: 20.5')), '31mb')
  assert.equal(await limit(configWith('maxSizeMB: 12.5')), '14mb')
})

test('a project with no media limit above 10 MB, or no media config, keeps 11 MB (10 MB of file and the rest of the body)', async () => {
  assert.equal(await limit(configWith('maxSizeMB: 5')), '11mb')
  assert.equal(await limit('export const APP_CONFIG_OVERRIDES = {}\n'), '11mb')
  assert.equal(await limit(null), '11mb')
})

test('a config that does not load, or a project without jiti, keeps 11 MB', async () => {
  assert.equal(await limit('export const APP_CONFIG_OVERRIDES = {'), '11mb')
  assert.equal(await limit(configWith('maxSizeVideoMB: 50'), { jiti: false }), '11mb')
})
