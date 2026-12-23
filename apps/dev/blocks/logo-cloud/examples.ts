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
          image: 'https://assets.vercel.com/image/upload/front/favicon/vercel/180x180.png',
          alt: 'Vercel',
          url: 'https://vercel.com',
        },
        {
          image: 'https://assets.vercel.com/image/upload/v1662130559/nextjs/Icon_dark_background.png',
          alt: 'Next.js',
          url: 'https://nextjs.org',
        },
        {
          image: 'https://supabase.com/brand-assets/supabase-logo-icon.png',
          alt: 'Supabase',
          url: 'https://supabase.com',
        },
        {
          image: 'https://images.ctfassets.net/fzn2n1nzq965/HTTOloNPhisV9P4hlMPNA/cacf1bb88b9fc492dfad34378d844280/Stripe_icon_-_square.svg',
          alt: 'Stripe',
          url: 'https://stripe.com',
        },
      ],
    },
  },
]
