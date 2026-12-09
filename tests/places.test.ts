import { describe, expect, it } from 'vitest'
import { placeName } from '../src/lib/places'

// Addresses as OpenStreetMap gives them (Nominatim, in Italian) for points along the coast.
describe('the name of the place a session started from', () => {
  it('takes the district of a city', () => {
    expect(placeName({ suburb: 'Barcola', town: 'Prosecco', city: 'Trieste' })).toBe('Barcola')
  })

  it('takes a town rather than one of its districts', () => {
    expect(placeName({ suburb: 'Olmo', town: 'Capodistria', municipality: 'Capodistria' })).toBe('Capodistria')
  })

  it('leaves out names in two languages and what is in brackets', () => {
    expect(placeName({ suburb: 'Koper / Capodistria (naselje)', town: 'Capodistria', municipality: 'Capodistria' })).toBe('Capodistria')
    expect(placeName({ suburb: 'Grado (centro)' })).toBe('Grado')
  })

  it('takes a village as it is', () => {
    expect(placeName({ village: 'Duino', city: 'Duino Aurisina' })).toBe('Duino')
    expect(placeName({ hamlet: 'Borgo Santo Stefano', suburb: 'Altipiano Ovest', village: 'Contovello', city: 'Trieste' })).toBe('Contovello')
  })

  it('has no name without a place', () => {
    expect(placeName({})).toBeNull()
  })
})
