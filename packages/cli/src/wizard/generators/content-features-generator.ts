/**
 * Content Features Generator
 *
 * Copies optional entities and blocks based on content feature selections:
 * - Pages: Copies pages entity + hero block
 * - Blog: Copies posts entity + post-content block
 * - Neither: No entities or blocks are copied
 */

import fs from 'fs-extra'
import path from 'path'
import type { WizardConfig } from '../types.js'
import { getTemplatesDir } from './templates-dir.js'
import { removeEntityPermissions } from './config-generator.js'

/**
 * Get the features directory path
 */
function getFeaturesDir(templatesDir: string): string {
  return path.join(templatesDir, 'features')
}

/**
 * Get the target theme directory in the user's project
 */
function getProjectRoot(): string {
  return path.resolve(process.cwd())
}

/**
 * Copy pages feature (pages entity + hero block)
 */
async function copyPagesFeature(config: WizardConfig, templatesDir: string): Promise<void> {
  const featuresDir = getFeaturesDir(templatesDir)
  const targetThemeDir = getProjectRoot()

  // Copy pages entity
  const sourcePagesEntity = path.join(featuresDir, 'pages', 'entities', 'pages')
  const targetEntitiesDir = path.join(targetThemeDir, 'entities', 'pages')

  if (await fs.pathExists(targetEntitiesDir)) {
    // The project template ships its own pages entity; merging the feature's files over it would mix two migration sets
  } else if (await fs.pathExists(sourcePagesEntity)) {
    await fs.copy(sourcePagesEntity, targetEntitiesDir)
  } else {
    console.warn(`Warning: Pages entity not found at: ${sourcePagesEntity}`)
  }

  // Copy hero block
  const sourceHeroBlock = path.join(featuresDir, 'pages', 'blocks', 'hero')
  const targetHeroBlock = path.join(targetThemeDir, 'blocks', 'hero')

  if (await fs.pathExists(sourceHeroBlock)) {
    await fs.copy(sourceHeroBlock, targetHeroBlock)
  } else {
    console.warn(`Warning: Hero block not found at: ${sourceHeroBlock}`)
  }
}

/**
 * Copy blog feature (posts entity + post-content block)
 */
async function copyBlogFeature(config: WizardConfig, templatesDir: string): Promise<void> {
  const featuresDir = getFeaturesDir(templatesDir)
  const targetThemeDir = getProjectRoot()

  // Copy posts entity
  const sourcePostsEntity = path.join(featuresDir, 'blog', 'entities', 'posts')
  const targetPostsEntity = path.join(targetThemeDir, 'entities', 'posts')

  if (await fs.pathExists(targetPostsEntity)) {
    // The project template (blog, starter) ships its own posts entity; merging the feature's files over it would
    // mix two migration sets (the feature's 003_add_status.sql lands after the theme's 002_add_featured.sql)
  } else if (await fs.pathExists(sourcePostsEntity)) {
    await fs.copy(sourcePostsEntity, targetPostsEntity)
  } else {
    console.warn(`Warning: Posts entity not found at: ${sourcePostsEntity}`)
  }

  // Copy post-content block
  const sourcePostContentBlock = path.join(featuresDir, 'blog', 'blocks', 'post-content')
  const targetPostContentBlock = path.join(targetThemeDir, 'blocks', 'post-content')

  if (await fs.pathExists(sourcePostContentBlock)) {
    await fs.copy(sourcePostContentBlock, targetPostContentBlock)
  } else {
    console.warn(`Warning: Post-content block not found at: ${sourcePostContentBlock}`)
  }
}

/**
 * The starter template bundles the pages and posts entities and the page builder blocks. The content question decides
 * whether the project has them: an entity that was not chosen is taken out with its API, messages, migrations and
 * sample data (they live in its folder), so it has no table, no menu entry and no permissions, and the blocks go when
 * neither entity that uses them is left (#646). Other templates ship neither, and the features add them (see below).
 */
export async function pruneUnselectedContentFeatures(config: WizardConfig, template: string): Promise<void> {
  if (template !== 'starter') return
  const root = getProjectRoot()
  const { pages, blog } = config.contentFeatures

  if (!pages) await fs.remove(path.join(root, 'entities', 'pages'))
  if (!blog) await fs.remove(path.join(root, 'entities', 'posts'))
  if (!pages && !blog) {
    const blocksDir = path.join(root, 'blocks')
    if (await fs.pathExists(blocksDir)) {
      for (const entry of await fs.readdir(blocksDir)) {
        if (entry !== '.gitkeep') await fs.remove(path.join(blocksDir, entry))
      }
    }
  }

  const permissionsPath = path.join(root, 'config', 'permissions.config.ts')
  if (await fs.pathExists(permissionsPath)) {
    let content = await fs.readFile(permissionsPath, 'utf-8')
    if (!pages) content = removeEntityPermissions(content, 'pages')
    if (!blog) content = removeEntityPermissions(content, 'posts')
    await fs.writeFile(permissionsPath, content, 'utf-8')
  }
}

/**
 * Copy content features based on wizard configuration
 *
 * Combinations:
 * - Neither: No entities or blocks copied
 * - Pages only: pages entity + hero block copied
 * - Blog only: posts entity + post-content block copied
 * - Both: pages entity + hero block + posts entity + post-content block copied
 *
 * @param templatesDir - The core templates to copy from; see copyStarterTheme
 *   for why the generator passes it.
 * @param template - The project template; the starter already has both features.
 */
export async function copyContentFeatures(config: WizardConfig, templatesDir?: string, template?: string): Promise<void> {
  // Skip if no content features are enabled
  if (!config.contentFeatures.pages && !config.contentFeatures.blog) {
    return
  }
  // The starter ships both entities and its own blocks, and pruneUnselectedContentFeatures takes out what was not
  // chosen: the features' older hero would replace the starter's, and post-content would be a block it never had (#646)
  if (template === 'starter') return

  const sourceTemplatesDir = templatesDir ?? getTemplatesDir()

  // Copy pages feature if enabled
  if (config.contentFeatures.pages) {
    await copyPagesFeature(config, sourceTemplatesDir)
  }

  // Copy blog feature if enabled
  if (config.contentFeatures.blog) {
    await copyBlogFeature(config, sourceTemplatesDir)
  }
}
