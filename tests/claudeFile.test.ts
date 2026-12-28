import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { build } from 'vite'

it('the file to paste into Supabase is the one these sources make', async () => {
  const made = await build({ configFile: 'vite.claude.config.ts', logLevel: 'silent', build: { write: false } })
  const { output } = (Array.isArray(made) ? made[0] : made) as { output: { code: string }[] }
  expect(output).toHaveLength(1)
  expect(output[0].code, 'manca «npm run build:claude»').toBe(readFileSync('supabase/functions/foillog/index.ts', 'utf8'))
})
