/** When the commit the app was built from was made (ISO 8601), injected by Vite: the app's version. */
declare const __APP_VERSION__: string
/** Short hash of that commit, or empty. */
declare const __APP_COMMIT__: string

interface ImportMetaEnv {
  /** The key of the satellite pictures: see scripts/esri.ts. */
  readonly VITE_ESRI_KEY?: string
}
