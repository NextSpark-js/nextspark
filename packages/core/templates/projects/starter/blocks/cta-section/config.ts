import type { BlockConfig } from '@nextsparkjs/core/types/blocks'

export const config: Omit<BlockConfig, 'schema' | 'fieldDefinitions' | 'Component' | 'examples'> = {
  slug: 'cta-section',
  name: {
    en: 'CTA Section',
    es: 'Sección de llamada a la acción'
  },
  description: {
    en: 'Call-to-action section with title, description, and action buttons',
    es: 'Sección de llamada a la acción con título, descripción y botones de acción'
  },
  category: 'cta',
  icon: 'Megaphone',
  scope: ['pages']
}
