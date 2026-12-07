import handler from '@tanstack/react-start/server-entry'
import { handleApi } from './server/api'
import { isQuarryData, serveQuarryData } from './server/quarry-data'
import type { Env } from './server/env'

export { FoxLakeWorld, MapleStreetWorld } from './server/maplestreet-world'
export { AnglerLake } from './server/angler-lake'
export { BushLeagueMatch } from './server/bushleague-match'
export { HoodLot } from './server/hood-lot'
export { DartsRoom } from './server/darts-room'
export { QuarryWorld } from './server/quarry-world'

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url)
    if (pathname.startsWith('/api/')) return handleApi(request, env)
    if (isQuarryData(pathname)) {
      const data = await serveQuarryData(request, env, ctx)
      if (data) return data
    }
    return handler.fetch(request)
  },
}
