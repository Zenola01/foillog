import { SUPABASE_URL } from './src/config.ts'

const MAPS = 'https://ibasemaps-api.arcgis.com https://tiles.openfreemap.org'
const OTHERS = 'https://api.open-meteo.com https://historical-forecast-api.open-meteo.com https://archive-api.open-meteo.com https://nominatim.openstreetmap.org'

/**
 * The published page runs only the site's own scripts and talks only to the services it uses: were somebody
 * else's code ever to get in, it could neither run nor send a rider's data anywhere. A new service goes here
 * too, or the browser blocks it.
 */
export const POLICY = [
  "default-src 'self'",
  // React, the charts and the map write styles on the elements.
  "style-src 'self' 'unsafe-inline'",
  `img-src 'self' data: blob: ${MAPS}`,
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  `connect-src 'self' data: blob: ${SUPABASE_URL} ${MAPS} ${OTHERS}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ')
