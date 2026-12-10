import type { BlockConfig } from '@nextsparkjs/core/types/blocks'

export const config: Omit<BlockConfig, 'schema' | 'fieldDefinitions' | 'Component' | 'examples'> = {
  slug: 'hero',
  name: {
    en: 'Hero Section',
    es: 'Sección hero'
  },
  description: {
    en: 'Full-width hero section with title, subtitle, CTA button, and background image',
    es: 'Sección hero de ancho completo con título, subtítulo, botón de acción e imagen de fondo'
  },
  category: 'hero',
  icon: 'Rocket',
  scope: ['pages', 'posts']
}
