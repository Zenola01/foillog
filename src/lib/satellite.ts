/**
 * The satellite pictures under the tracks, Esri World Imagery. Esri wants a key of the site's own, kept out of
 * public code: `npm run esri` stores it where the site is built.
 */
export const SATELLITE_TILES = `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${import.meta.env.VITE_ESRI_KEY ?? ''}`
