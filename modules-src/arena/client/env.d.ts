interface ImportMetaEnv {
  readonly VITE_POOL_SERVER_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}

declare module '*.wasm?url' {
  const url: string
  export default url
}
