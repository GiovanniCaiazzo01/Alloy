import { defineConfig } from 'astro/config'
import starlight from '@astrojs/starlight'

export default defineConfig({
  integrations: [
    starlight({
      title: 'Alloy',
      sidebar: [
        { label: 'Quick start', link: '/' },
        { label: 'Learn', items: ['concepts'] },
        { label: 'Guides', items: ['studio', 'cli', 'configuration', 'mcp', 'recipes', 'contributing'] },
        { label: 'Reference', items: ['api'] },
      ],
    }),
  ],
})
