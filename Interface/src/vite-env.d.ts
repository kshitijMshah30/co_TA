/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_USE_MOCK?: string
  readonly VITE_BACKEND_CONTRACT?: string
  readonly VITE_API_BASE_URL?: string
  readonly VITE_API_PATH?: string
  readonly VITE_IMAGE_TRANSFER?: string
  readonly VITE_CONTRACT_MINIMAL?: string
  readonly VITE_API_TIMEOUT_MS?: string
  readonly VITE_API_AUTH?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
