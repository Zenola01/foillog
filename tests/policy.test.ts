import { globSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { POLICY } from '../policy'

/** Only ever opened as links, or written and never opened. */
const LINKS = [
  'claude.ai',
  'claude.com',
  'creativecommons.org',
  'github.com',
  'nominatim.org',
  'notebooklm.google.com',
  'open-meteo.com',
  'openfreemap.org',
  'www.esri.com',
  'www.garanteprivacy.it',
  'www.openmaptiles.org',
  'www.openstreetmap.org',
  'www.garmin.com',
  'www.topografix.com',
  'www.w3.org',
]

it('lets the published page reach every service the app talks to, and no other', () => {
  const src = join(import.meta.dirname, '..', 'src')
  const text = globSync('**/*.{ts,tsx}', { cwd: src, exclude: ['claude/**'] })
    .map((f) => readFileSync(join(src, f), 'utf8'))
    .join('\n')
  const hosts = (s: string) => [...new Set([...s.matchAll(/https?:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]))].sort()
  expect(hosts(text).filter((h) => !LINKS.includes(h))).toEqual(hosts(POLICY))
})
