import type { BlockConfig } from '@nextsparkjs/core/types/blocks'

export const config: Omit<BlockConfig, 'schema' | 'fieldDefinitions' | 'Component' | 'examples'> = {
  slug: 'text-content',
  name: {
    en: 'Text Content',
    es: 'Contenido de texto'
  },
  description: {
    en: 'Rich text content block for paragraphs, lists, and formatted text',
    es: 'Bloque de texto enriquecido para párrafos, listas y texto con formato'
  },
  category: 'content',
  icon: 'FileText',
  scope: ['pages']
}
