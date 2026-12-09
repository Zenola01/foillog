import { describe, expect, it } from 'vitest'
import { haversine } from '../src/lib/geo'
import { pickPlace, placeNames, type NearPlace, type PlaceKind } from '../src/lib/places'

const names = (a: Parameters<typeof placeNames>[0]) => placeNames(a).map((n) => n.name)

// Addresses as OpenStreetMap gives them (Nominatim, in Italian) for points along the coast.
describe('the places an address names', () => {
  it('takes the district of a city', () => {
    expect(names({ suburb: 'Barcola', town: 'Prosecco', city: 'Trieste' })).toEqual(['Barcola', 'Prosecco', 'Trieste'])
  })

  it('takes a town rather than one of its districts', () => {
    expect(names({ suburb: 'Olmo', town: 'Capodistria', municipality: 'Capodistria' })).toEqual(['Capodistria', 'Olmo'])
  })

  it('leaves out names in two languages and what is in brackets', () => {
    expect(names({ suburb: 'Koper / Capodistria (naselje)', town: 'Capodistria', municipality: 'Capodistria' })).toEqual(['Capodistria'])
    expect(names({ suburb: 'Grado (centro)' })).toEqual(['Grado'])
  })

  it('has no name without a place', () => {
    expect(placeNames({})).toEqual([])
  })
})

// Places and heights as OpenStreetMap and Open-Meteo give them, from public points on the shore.
const near = (from: [number, number], fromHeight: number, places: [string, PlaceKind, number, number, number][]): NearPlace[] =>
  places.map(([name, kind, lat, lon, h]) => ({ name, kind, distance: haversine(from[0], from[1], lat, lon), rise: h - fromHeight }))

describe('the place a session started from', () => {
  it('names the shore, not the village up the hill that reaches down to it (Barcola, not Contovello)', () => {
    const at = near([45.684, 13.736], 0, [
      ['Contovello', 'village', 45.7025, 13.7328, 259],
      ['Barcola', 'district', 45.6811, 13.7547, 18],
      ['Trieste', 'city', 45.6496, 13.7773, 18],
    ])
    expect(pickPlace(at)).toBe('Barcola')
  })

  it('names the beach further along rather than the village above the coast road', () => {
    const at = near([45.6935, 13.7233], 0, [
      ['Contovello', 'village', 45.7025, 13.7328, 259],
      ['Barcola', 'district', 45.6811, 13.7547, 18],
      ['Trieste', 'city', 45.6496, 13.7773, 18],
    ])
    expect(pickPlace(at)).toBe('Barcola')
  })

  it('takes the town over a district or hamlet about as near (Muggia, not Borgo San Cristoforo)', () => {
    const at = near([45.6046, 13.7666], 24, [
      ['Riostorto', 'village', 45.5974, 13.7735, 86],
      ['Borgo San Cristoforo', 'hamlet', 45.6018, 13.7627, 47],
      ['Muggia', 'town', 45.6014, 13.7748, 45],
    ])
    expect(pickPlace(at)).toBe('Muggia')
  })

  it('takes the town over a hamlet about as near (Sistiana, not Borgo San Mauro)', () => {
    const at = near([45.769, 13.63], 0, [
      ['Borgo San Mauro', 'hamlet', 45.7664, 13.6415, 88],
      ['Sistiana', 'town', 45.7716, 13.6373, 72],
      ['Duino Aurisina', 'city', 45.7704, 13.6753, 232],
    ])
    expect(pickPlace(at)).toBe('Sistiana')
  })

  it('takes the village on the beach over the town 4 km away (Navene, not Malcesine)', () => {
    const at = near([45.796, 10.837], 65, [
      ['Navene', 'village', 45.7991, 10.8382, 69],
      ['Malcesine', 'city', 45.7685, 10.8315, 537],
    ])
    expect(pickPlace(at)).toBe('Navene')
  })

  it('keeps a town on a steep coast when there is nothing else', () => {
    expect(pickPlace(near([40.627, 14.485], 0, [['Positano', 'town', 40.6281, 14.4848, 120]]))).toBe('Positano')
    expect(pickPlace([])).toBeNull()
  })
})
