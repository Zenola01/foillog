import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import 'maplibre-gl/dist/maplibre-gl.css'
import './index.css'
import App from './App.tsx'

// A rider who presses «Connetti» in Claude is sent to the site with the request in the address. Supabase can
// send them only to a plain path, and here the pages are after the «#».
const request = new URLSearchParams(location.search).get('authorization_id')
if (request) history.replaceState(null, '', `${location.pathname}#/appunti/claude/consenti?${new URLSearchParams({ authorization_id: request })}`)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
