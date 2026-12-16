import handler from '@tanstack/react-start/server-entry'
import { handleApi } from './server/api'
import { isHomeBuilderAsset, serveHomeBuilderAsset } from './server/homebuilder-assets'
import { isQuarryData, serveQuarryData } from './server/quarry-data'
import type { Env } from './server/env'
import { genealogyViewer, isGenealogyPage } from './server/genealogy/flag'

export { FoxLakeWorld, MapleStreetWorld } from './server/maplestreet-world'
export { AnglerLake } from './server/angler-lake'
export { HoodLot } from './server/hood-lot'
export { DartsRoom } from './server/darts-room'
export { QuarryWorld } from './server/quarry-world'
export { GenealogyResearch } from './server/genealogy/research-do'

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/api/')) return handleApi(request, env)
    if (isQuarryData(pathname)) {
      const data = await serveQuarryData(request, env, ctx)
      if (data) return data
    }
    if (isHomeBuilderAsset(pathname)) {
      const asset = await serveHomeBuilderAsset(request, env, ctx)
      if (asset) return asset
    }
    if (isGenealogyPage(pathname) && !(await genealogyViewer(request, env))) {
      const missing = new URL(request.url)
      missing.pathname = '/__not-found'
      missing.search = ''
      return handler.fetch(new Request(missing, { method: 'GET', headers: request.headers }))
    }
    return handler.fetch(request)
  },
}
