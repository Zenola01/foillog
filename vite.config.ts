import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { execSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig, type Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { POLICY } from './policy.ts'
import { OWNER } from './src/config.ts'

/** A line from git about the commit being built, or empty outside a repository. */
const git = (args: string) => {
  try {
    return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim()
  } catch {
    return ''
  }
}

/** The security policy in the page itself: GitHub Pages cannot send it beside. Not in development, where Vite adds scripts of its own. */
const policy: Plugin = {
  name: 'policy',
  apply: 'build',
  transformIndexHtml: (html) => html.replace('<meta charset="UTF-8" />', `$&\n    <meta http-equiv="Content-Security-Policy" content="${POLICY}" />`),
}

/** What the site is not published without. */
const needed: Plugin = {
  name: 'needed',
  apply: 'build',
  configResolved() {
    if (!process.env.GITHUB_ACTIONS) return
    if (!(OWNER.name && OWNER.email)) throw new Error('Nella pagina Privacy mancano il nome e il contatto di chi gestisce il sito: src/config.ts')
    if (!process.env.VITE_ESRI_KEY) throw new Error('Manca la chiave di Esri per le foto satellitari: npm run esri')
  },
}

const LICENCES = 'licenze.txt'
/** What Vite's list of licences leaves out: the fonts, the service worker's library, and two notices the licences ask for. */
const otherLicences: Plugin = {
  name: 'other-licences',
  apply: 'build',
  closeBundle() {
    const text = (file: string) => readFileSync(join('node_modules', file), 'utf8').trim()
    appendFileSync(
      join(this.environment.config.build.outDir, LICENCES),
      [
        '',
        `## Barlow, Barlow Condensed (OFL-1.1)\n\n${text('@fontsource/barlow/LICENSE')}`,
        `## workbox (MIT)\n\n${text('workbox-core/LICENSE')}`,
        `## echarts, NOTICE\n\n${text('echarts/NOTICE')}`,
        '## mediabunny, source code\n\nhttps://github.com/Vanilagy/mediabunny',
        '',
      ].join('\n\n'),
    )
  },
}

// Served from https://<user>.github.io/foillog/
export default defineConfig({
  base: '/foillog/',
  define: {
    // The version is the time of the last commit: every release changes it, and the riders can tell
    // whether their app has updated by comparing it with the one announced.
    __APP_VERSION__: JSON.stringify(git('log -1 --format=%cI') || new Date().toISOString()),
    __APP_COMMIT__: JSON.stringify(git('rev-parse --short HEAD')),
  },
  plugins: [
    react(),
    tailwindcss(),
    needed,
    policy,
    otherLicences,
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.ico', 'favicon.svg', 'apple-touch-icon-180x180.png'],
      manifest: {
        name: 'FoilLog',
        short_name: 'FoilLog',
        description: 'Analizza e confronta le tue uscite in wing foil',
        lang: 'it',
        start_url: '/foillog/',
        scope: '/foillog/',
        display: 'standalone',
        orientation: 'any',
        theme_color: '#000000',
        background_color: '#000000',
        icons: [
          { src: 'pwa-64x64.png', sizes: '64x64', type: 'image/png' },
          { src: 'pwa-192x192.png', sizes: '192x192', type: 'image/png' },
          { src: 'pwa-512x512.png', sizes: '512x512', type: 'image/png' },
          { src: 'maskable-icon-512x512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png,ico,woff2}'],
        maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
        navigateFallback: 'index.html',
      },
    }),
  ],
  build: {
    chunkSizeWarningLimit: 1500,
    license: { fileName: LICENCES },
  },
})
