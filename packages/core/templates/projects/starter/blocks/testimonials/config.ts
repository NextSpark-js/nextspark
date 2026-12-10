import type { BlockConfig } from '@nextsparkjs/core/types/blocks'

export const config: Omit<BlockConfig, 'schema' | 'fieldDefinitions' | 'Component' | 'examples'> = {
  slug: 'testimonials',
  name: {
    en: 'Testimonials',
    es: 'Testimonios'
  },
  description: {
    en: 'Display customer testimonials with quotes, authors, and avatars',
    es: 'Muestra testimonios de clientes con citas, autores y avatares'
  },
  category: 'testimonials',
  icon: 'Quote',
  scope: ['pages']
}
