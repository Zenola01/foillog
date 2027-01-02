import { describe, expect, it } from 'vitest'
import { analyzeTrack } from '../src/lib/analysis/analyze'
import { exportFileName, exportText, type ExportInput } from '../src/lib/exportText'
import type { SimLeg } from '../src/lib/sim'
import type { GearItem, Note } from '../src/lib/types'
import { fmtDayYear, fmtTime, MS_TO_KN } from '../src/lib/units'
import { simTrack, T0 } from './helpers'

const kn = (v: number) => v / MS_TO_KN

const wing: GearItem = { id: 'w', kind: 'wing', name: 'Unit', size: '5' }
const old: GearItem = { id: 'o', kind: 'wing', name: 'Vecchia', size: '6', retired: true }
const board: GearItem = { id: 'b', kind: 'board', name: 'Sky', size: '85' }
const foil: GearItem = { id: 'f', kind: 'foil', name: 'HA', size: '1100' }

const legs: SimLeg[] = [
  ...Array.from({ length: 6 }, (_, k) => ({ twa: k % 2 ? -45 : 45, seconds: 40, kn: 18 })),
  ...Array.from({ length: 6 }, (_, k) => ({ twa: k % 2 ? 140 : -140, seconds: 40, kn: 24 })),
]
const summary = analyzeTrack(simTrack({ windFrom: 270, legs, noiseM: 0 }), null, { foilOnKn: 7, windOverride: 270 }).summary

const note = (kind: Note['kind'], title: string, body: string, updatedAt: number): Note => ({ id: title, kind, title, body, photos: [], createdAt: updatedAt, updatedAt })

const input = (o: Partial<ExportInput> = {}): ExportInput => ({
  rider: 'Anna',
  sessions: [
    {
      title: 'Prima con l’ala nuova',
      place: 'Spiaggia del porto',
      notes: 'Raffiche forti.\nMare formato.',
      windSpeed: kn(15),
      gear: [foil, wing, board],
      water: { waves: 1.5, crossWaves: true, strongCurrent: true, seaweed: true },
      summary,
    },
    { title: `Uscita del ${fmtDayYear(T0 - 86_400_000)}`, place: null, notes: '', windSpeed: null, gear: [], summary: { ...summary, start: T0 - 86_400_000, perf: null } },
  ],
  gear: [foil, old, wing, board],
  notes: [note('setting', 'Ala 5', 'Piedi più indietro.', 2), note('manovre', 'Strambate', 'Guardo l’uscita.', 1), note('setting', '', 'Albero corto con poco vento.', 3)],
  speedUnit: 'kn',
  distUnit: 'km',
  now: T0 + 3_600_000,
  ...o,
})

describe('the file for NotebookLM', () => {
  const text = exportText(input())
  const session = text.slice(text.indexOf('### '), text.indexOf('### ', text.indexOf('### ') + 1))

  it('says whose it is, when it was made and how to read it', () => {
    expect(text.startsWith('# FoilLog: uscite e appunti di Anna\n')).toBe(true)
    expect(text).toContain('l’altezza delle onde (a mezzo metro), la corrente e le alghe sono scritti dal rider')
    expect(text).toContain(`Esportato da FoilLog il ${fmtDayYear(T0 + 3_600_000)} alle ${fmtTime(T0 + 3_600_000)}. Velocità in nodi, distanze in chilometri.`)
    expect(text).toContain('I punteggi vanno da 1 a 100')
    expect(exportText(input({ rider: '' })).startsWith('# FoilLog: uscite e appunti\n')).toBe(true)
  })

  it('lists the gear kind by kind, what is no longer used last', () => {
    expect(text).toContain('## Attrezzatura\n\n- Ala: Unit 5 m²\n- Tavola: Sky 85 L\n- Foil: HA 1100 cm²\n- Ala: Vecchia 6 m² (non più in uso)\n')
  })

  it('writes each session out, the newest first, with the wind, the gear, the numbers and the notes', () => {
    expect(text).toContain('## Uscite (2)')
    expect(session.startsWith(`### ${fmtDayYear(T0)}, ${fmtTime(T0)} · Spiaggia del porto\n`)).toBe(true)
    expect(session).toContain('- Titolo: Prima con l’ala nuova\n')
    expect(session).toContain('- Vento: 15 kn in acqua, da O (270°)\n')
    expect(session).toContain('- Acqua: onde 1,5 m, da una direzione diversa dal vento; corrente forte; tante alghe\n')
    expect(session).toContain('- Attrezzatura: Unit 5 m², Sky 85 L, HA 1100 cm²\n')
    expect(session).toMatch(/- Durata \d+ min, distanza [\d,]+ km, in foil \d+% /)
    expect(session).toMatch(/- Velocità massima su 2 s [\d,]+ kn, su 5 s [\d,]+ kn, su 10 s [\d,]+ kn/)
    expect(session).toMatch(/- Bolina: VMG 12,\d kn, angolo 45°, velocità 18,0 kn, per \d+ min\n/)
    expect(session).toMatch(/- Poppa: VMG 18,\d kn, angolo 140°, velocità 24,0 kn/)
    expect(session).toMatch(/- Virate \d+, \d+ in foil, VMG nella virata [\d,]+ kn; strambate \d+, \d+ in foil, VMG nella strambata [\d,]+ kn; cadute 0\n/)
    expect(session).toMatch(/- Punteggi: complessivo \d+, bolina \d+, poppa \d+/)
    expect(session).toContain('- Note: Raffiche forti.\n  Mare formato.\n')
  })

  it('leaves out what a session does not have, and a title made by the app', () => {
    const older = text.slice(text.lastIndexOf('### ', text.indexOf('## Appunti')))
    expect(older).not.toContain('Titolo')
    expect(older).toContain('- Vento: da O (270°)\n')
    expect(older).toContain('- Acqua: non inserita\n')
    expect(older).toContain('- Attrezzatura: non scelta\n')
    expect(older).not.toContain('Bolina')
    expect(older).not.toContain('Punteggi')
    // Without the wind, nothing about the turns.
    const calm = exportText(input({ sessions: [{ title: '', place: null, notes: '', windSpeed: null, gear: [], summary: { ...summary, windDir: null, tacks: 0, jibes: 0 } }] }))
    expect(calm).not.toContain('adute')
  })

  it('adds the notes kind by kind, the latest first', () => {
    expect(text).toContain(
      '## Appunti (3)\n\n### Manovre\n\n#### Strambate (1 gen 1970)\nGuardo l’uscita.\n\n### Setting\n\n#### Senza titolo (1 gen 1970)\nAlbero corto con poco vento.\n\n#### Ala 5 (1 gen 1970)\nPiedi più indietro.\n',
    )
  })

  it('says so when there is nothing', () => {
    const empty = exportText(input({ sessions: [], gear: [], notes: [] }))
    expect(empty).not.toContain('## Attrezzatura')
    expect(empty).toContain('## Uscite (0)\n\nNessuna uscita.')
    expect(empty).toContain('## Appunti (0)\n\nNessun appunto.')
  })

  it('names the file after the day', () => {
    expect(exportFileName(new Date(2026, 11, 28, 9, 5).getTime())).toBe('foillog-2026-12-28.txt')
  })
})
