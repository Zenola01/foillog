// npm run esri: takes the key just copied from Esri's page, tries it, and stores it where the site is built,
// on this Mac and among the repository's secrets on GitHub. Esri wants it out of public code.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SITE = 'https://zenola01.github.io/'
const MAC = 'http://localhost:5174/'
const STYLE = 'https://basemapstyles-api.arcgis.com/arcgis/rest/services/styles/v2/styles/arcgis/imagery/standard'
const ROOT = join(import.meta.dirname, '..')

const stop = (why: string): never => {
  console.error(`\n${why}\nNon ho salvato niente.\n`)
  process.exit(1)
}

const key = execFileSync('pbpaste', { encoding: 'utf8' }).trim()
if (!/^AAP[\w.-]{40,}$/.test(key)) stop('L’ultima cosa copiata non è una chiave di Esri: copiala dalla sua pagina e ripeti il comando.')

/** Whether Esri gives the pictures to a page at this address. */
const works = async (from: string) => {
  const r = await fetch(`${STYLE}?token=${key}`, { headers: { Referer: from } }).catch(() => stop('Esri non risponde: controlla la connessione e riprova.'))
  return r.ok
}
const [site, mac, anywhere] = await Promise.all([SITE, MAC, 'https://example.com/'].map(works))
if (!site)
  stop(
    `Esri rifiuta la chiave per ${SITE}\nControlla che abbia il permesso «Basemap styles service» e quell’indirizzo tra i Referrers. Se l’hai creata adesso, aspetta qualche minuto e riprova.`,
  )

const file = join(ROOT, '.env.local')
const others = existsSync(file) ? readFileSync(file, 'utf8').split('\n').filter((l) => l && !l.startsWith('VITE_ESRI_KEY=')) : []
writeFileSync(file, [...others, `VITE_ESRI_KEY=${key}`, ''].join('\n'), { mode: 0o600 })

let github = 'salvata tra i segreti del repository'
try {
  execFileSync('gh', ['secret', 'set', 'ESRI_KEY'], { cwd: ROOT, input: key, stdio: ['pipe', 'ignore', 'ignore'] })
} catch {
  github = 'NON salvata: il programma gh non è riuscito a collegarsi'
}

console.log(`\nLa chiave funziona.\nSu questo Mac: salvata in .env.local, che resta fuori dal codice pubblico.\nSu GitHub: ${github}.`)
if (!mac) console.log(`Esri la rifiuta per ${MAC}: sul Mac le foto satellitari non si vedranno, sul sito sì.`)
if (anywhere) console.log('Attenzione: funziona anche da altri siti. Nella pagina della chiave controlla il campo Referrers.')
console.log('')
