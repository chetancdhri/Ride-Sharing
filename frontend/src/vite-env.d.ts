/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_CARTO_API_KEY?: string;
  /** "1" builds the portfolio demo (backend simulated in the browser, see src/demo). */
  readonly VITE_DEMO?: string;
}
