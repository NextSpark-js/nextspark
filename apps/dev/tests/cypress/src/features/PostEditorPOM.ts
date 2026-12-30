/**
 * PostEditorPOM - the block editor of posts; excerpt, image and categories are in its Settings view
 *
 * @example
 * const editor = PostEditorPOM.create()
 * editor.visitCreate().waitForEditor().setTitle('My Post').setSlug('my-post').addBlock('hero').save()
 */

import { BlockEditorBasePOM } from '../core/BlockEditorBasePOM'
import entitiesConfig from '../../fixtures/entities.json'

export class PostEditorPOM extends BlockEditorBasePOM {
  protected entitySlug = entitiesConfig.entities.posts.slug

  static create(): PostEditorPOM {
    return new PostEditorPOM()
  }
}

export default PostEditorPOM
