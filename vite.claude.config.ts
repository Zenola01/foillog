import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'

// `npm run build:claude`: the function «foillog» (src/claude) in one file, to paste into the Supabase
// dashboard. Its packages stay out, each with its version: Supabase fetches them when it deploys.

const { devDependencies: versions } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as {
  devDependencies: Record<string, string>
}

const BANNER = `// FoilLog in Claude: la funzione «foillog» di Supabase.
// La scrive \`npm run build:claude\` a partire da src/claude: non va cambiata qui.
// @ts-nocheck`

export default defineConfig({
  publicDir: false,
  plugins: [
    {
      name: 'packages-by-version',
      enforce: 'pre',
      resolveId(id, importer) {
        if (!importer || /^[./]/.test(id)) return null
        if (!versions[id]) this.error(`${id} non è tra i pacchetti di sviluppo di package.json`)
        return { id: `npm:${id}@${versions[id]}`, external: true }
      },
    },
  ],
  build: {
    outDir: 'supabase/functions/foillog',
    target: 'es2023',
    minify: false,
    lib: { entry: 'src/claude/index.ts', formats: ['es'], fileName: () => 'index.ts' },
    rolldownOptions: { output: { banner: BANNER } },
  },
})
