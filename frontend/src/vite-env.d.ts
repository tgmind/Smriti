/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_SUPABASE_URL: string;
  readonly VITE_SUPABASE_ANON_KEY: string;
  readonly VITE_GOOGLE_CLIENT_ID: string;
  readonly VITE_ENABLE_SUPABASE_GOOGLE_PKCE?: string;
  readonly VITE_ADSENSE_CLIENT?: string;
  readonly VITE_ADSENSE_SLOT_PLAYER_COVER?: string;
  readonly VITE_ADSENSE_SLOT_LIBRARY?: string;
  readonly VITE_ADSENSE_SLOT_PROGRESS?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
