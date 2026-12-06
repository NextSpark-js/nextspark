import type { BlockConfig } from '@nextsparkjs/core/types/blocks'

export const config: Omit<BlockConfig, 'schema' | 'fieldDefinitions' | 'Component' | 'examples'> = {
  slug: 'features-grid',
  name: 'Features Grid',
  description: {
    en: 'Grid layout displaying multiple features with icons, titles, and descriptions',
    es: 'Cuadrícula que muestra varias características con íconos, títulos y descripciones'
  },
  category: 'content',
  icon: 'Grid',
  scope: ['pages']
}
