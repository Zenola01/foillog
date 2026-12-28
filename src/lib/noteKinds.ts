import type { Note, NoteKind } from './types'

// The kinds of notes («Appunti»), in the order the page lists them, each with an example for the form.

export const NOTE_KINDS: readonly { key: NoteKind; label: string; title: string; body: string }[] = [
  { key: 'manovre', label: 'Manovre', title: 'Strambate', body: 'Guardo l’uscita prima di cambiare mani.' },
  { key: 'andature', label: 'Andature', title: 'Bolina', body: 'Peso avanti, stringo solo quando sono in volo.' },
  { key: 'setting', label: 'Setting', title: 'Ala 5 con 18 nodi', body: 'Piedi un po’ più indietro sulla tavola.' },
  { key: 'meteo', label: 'Meteo', title: 'Termica', body: 'Entra verso le 13 e cala dopo le 17.' },
  { key: 'spot', label: 'Spot', title: 'Spiaggia del porto', body: 'Si entra a sinistra del molo, attenzione agli scogli.' },
  { key: 'altro', label: 'Altro', title: 'Da comprare', body: 'Leash nuovo.' },
]

/** A kind as stored: anything unknown, or missing in notes written before there were kinds, is «Altro». */
export const noteKind = (k: unknown): NoteKind => NOTE_KINDS.find((x) => x.key === k)?.key ?? 'altro'

/** The notes kind by kind, in the page's order, the latest changed first; kinds with none are left out. */
export function byKind(notes: Note[]) {
  return NOTE_KINDS.map((k) => ({
    ...k,
    notes: notes.filter((n) => noteKind(n.kind) === k.key).sort((a, b) => b.updatedAt - a.updatedAt),
  })).filter((g) => g.notes.length > 0)
}
