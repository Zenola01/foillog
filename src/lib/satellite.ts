/**
 * The satellite pictures under the tracks, Esri World Imagery. Esri wants a key of the site's own, kept out of
 * public code: `npm run esri` stores it where the site is built.
 */
export const SATELLITE_TILES = `https://ibasemaps-api.arcgis.com/arcgis/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}?token=${import.meta.env.VITE_ESRI_KEY ?? ''}`

/** Whose the pictures are, in the words of Esri's own service. */
export const SATELLITE_NAMES = 'Esri, Vantor, GeoEye, Earthstar Geographics, CNES/Airbus DS, USDA, USGS, AeroGRID, IGN e la comunità GIS'
