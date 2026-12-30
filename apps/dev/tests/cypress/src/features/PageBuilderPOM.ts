/**
 * PageBuilderPOM - the block editor of pages
 *
 * @example
 * const editor = PageBuilderPOM.create()
 * editor.visitCreate().waitForEditor().setTitle('My Page').setSlug('my-page').addBlock('hero').save()
 */

import { BlockEditorBasePOM } from '../core/BlockEditorBasePOM'
import entitiesConfig from '../../fixtures/entities.json'

export class PageBuilderPOM extends BlockEditorBasePOM {
  protected entitySlug = entitiesConfig.entities.pages.slug

  static create(): PageBuilderPOM {
    return new PageBuilderPOM()
  }
}

export default PageBuilderPOM
