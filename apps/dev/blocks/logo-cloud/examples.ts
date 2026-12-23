import type { BlockExample } from '@nextsparkjs/core/types/blocks'

export const examples: BlockExample[] = [
  {
    name: 'Default',
    description: 'Logo cloud showing trusted brands',
    props: {
      title: 'Trusted by Leading Companies',
      backgroundColor: 'gray-50',
      logos: [
        {
          image: 'https://upload.wikimedia.org/wikipedia/commons/2/2f/Google_2015_logo.svg',
          alt: 'Google',
          url: 'https://www.google.com',
        },
        {
          image: 'https://upload.wikimedia.org/wikipedia/commons/4/44/Microsoft_logo.svg',
          alt: 'Microsoft',
          url: 'https://www.microsoft.com',
        },
        {
          image: 'https://upload.wikimedia.org/wikipedia/commons/a/a9/Amazon_logo.svg',
          alt: 'Amazon',
          url: 'https://www.amazon.com',
        },
        {
          image: 'https://upload.wikimedia.org/wikipedia/commons/0/08/Netflix_2015_logo.svg',
          alt: 'Netflix',
          url: 'https://www.netflix.com',
        },
      ],
    },
  },
]
