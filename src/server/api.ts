import { z } from 'zod'
import type { Env } from './env'
import { HttpError, json } from './http'
import { accountSettings, poolAccount, workspaceAccess, workspaceAdmin } from './routes/account'
import { poolCueOverlay, poolPractice, poolPreferences } from './routes/pool'
import { racing } from './routes/racing'
import { fairway } from './routes/fairway'
import { bridge } from './routes/bridge'
import { railsetup } from './routes/railsetup'
import { homebuilderProjects } from './routes/homebuilder'
import { railsetupCoach } from './routes/railsetup-coach'
import { arenaStats } from './routes/arena-stats'
import { angler } from './routes/angler'
import { anglerLake } from './routes/angler-lake'
import { rackreel } from './routes/rackreel'
import { rackreelLobbies } from './routes/rackreel-lobbies'
import { takeflight } from './routes/takeflight'
import { trucksim } from './routes/trucksim'
import { quarry } from './routes/quarry'
import { casino } from './routes/casino'
import { sunvault } from './routes/sunvault'
import { slotWallet } from './routes/slot-wallet'
import { beanstalk } from './routes/beanstalk'
import { modollaz } from './routes/modollaz'
import { darts } from './routes/darts'
import { dartsRecords } from './routes/darts-records'
import { dartsSettings } from './routes/darts-settings'
import { moduleTuning } from './routes/module-tuning'
import { modulePlays } from './routes/module-plays'
import { hood } from './routes/hood'
import { park } from './routes/park'
import { parkRides } from './routes/park-rides'
import { maplestreet } from './routes/maplestreet'
import { maplestreetItems } from './routes/maplestreet-items'
import { maplestreetVehicles } from './routes/maplestreet-vehicles'
import { shorttrackCars } from './routes/shorttrack-cars'
import { shorttrackPaint } from './routes/shorttrack-paint'
import { shorttrackHandling } from './routes/shorttrack-handling'
import { maplestreetSuggest } from './routes/maplestreet-suggest'
import { meshy } from './routes/meshy'
import { imageEditor } from './routes/image-editor'
import { clipart } from './routes/clipart'
import { slang } from './routes/slang.js'
import { groupChat } from './routes/chat'
import { moduleScores } from './routes/scores'
import { moduleLayout } from './routes/module-layout'
import { trackBuilder } from './routes/track-builder'
import { lifesimTuning } from './routes/lifesim-tuning'
import { worldEdits } from './routes/world-edits'
import { scoreNotices } from './routes/score-notices'
import { siteChanges } from './routes/site-changes'
import { songmaker } from './routes/songmaker'
import { asset, learning, library, lyricPresets, lyricRules, studio } from './routes/studio'
import { chatHistory } from './routes/chat-history'
import { voice } from './routes/voice'
import { axiomRadar } from './routes/axiom-radar'
import { axiomBot } from './routes/axiom-bot'
import { axiomHost } from './routes/axiom-host'
import { pcImages } from './routes/pc-images'
import { excelAssist } from './routes/excel-assist'
import { music } from './routes/music'
import { gspro } from './routes/gspro'
import { genealogy, genealogyFlag } from './routes/genealogy'
import { sportsDesk } from './routes/sports-desk'
import { squadStudio } from './routes/squad-studio'
import { tiktok } from './routes/tiktok'

const routes: Record<string, (request: Request, env: Env) => Promise<Response>> = {
  '/api/pool-account': poolAccount,
  '/api/workspace-access': workspaceAccess,
  '/api/workspace-admin': workspaceAdmin,
  '/api/site-changes': siteChanges,
  '/api/site-changes/sync': siteChanges,
  '/api/account-settings': accountSettings,
  '/api/pool-practice': poolPractice,
  '/api/pool-preferences': poolPreferences,
  '/api/pool-cue-overlay': poolCueOverlay,
  '/api/racing': racing,
  '/api/fairway': fairway,
  '/api/bridge': bridge,
  '/api/railsetup': railsetup,
  '/api/homebuilder-projects': homebuilderProjects,
  '/api/railsetup-coach': railsetupCoach,
  '/api/arena-stats': arenaStats,
  '/api/angler': angler,
  '/api/angler-lake': anglerLake,
  '/api/rackreel': rackreel,
  '/api/rackreel-lobbies': rackreelLobbies,
  '/api/takeflight': takeflight,
  '/api/trucksim': trucksim,
  '/api/quarry': quarry,
  '/api/casino': casino,
  '/api/sunvault': sunvault,
  '/api/slot-wallet': slotWallet,
  '/api/beanstalk': beanstalk,
  '/api/modollaz': modollaz,
  '/api/darts': darts,
  '/api/darts-records': dartsRecords,
  '/api/darts-settings': dartsSettings,
  '/api/hood': hood,
  '/api/park': park,
  '/api/park-rides': parkRides,
  '/api/maplestreet': maplestreet,
  '/api/maplestreet-items': maplestreetItems,
  '/api/maplestreet-vehicles': maplestreetVehicles,
  '/api/shorttrack-cars': shorttrackCars,
  '/api/shorttrack-paint': shorttrackPaint,
  '/api/shorttrack-handling': shorttrackHandling,
  '/api/maplestreet-suggest': maplestreetSuggest,
  '/api/meshy': meshy,
  '/api/image-editor': imageEditor,
  '/api/clipart': clipart,
  '/api/slang': slang,
  '/api/group-chat': groupChat,
  '/api/module-scores': moduleScores,
  '/api/module-layout': moduleLayout,
  '/api/module-tuning': moduleTuning,
  '/api/module-plays': modulePlays,
  '/api/track-builder': trackBuilder,
  '/api/lifesim-tuning': lifesimTuning,
  '/api/world-edits': worldEdits,
  '/api/score-notices': scoreNotices,
  '/api/studio': studio,
  '/api/chat-history': chatHistory,
  '/api/library': library,
  '/api/asset': asset,
  '/api/learning': learning,
  '/api/lyric-presets': lyricPresets,
  '/api/lyric-rules': lyricRules,
  '/api/songmaker': songmaker,
  '/api/voice': voice,
  '/api/music': music,
  '/api/gspro': gspro,
  '/api/gspro/ingest': gspro,
  '/api/genealogy-flag': genealogyFlag,
  '/api/admin/axiom/data': axiomRadar,
  '/api/admin/axiom/stream': axiomRadar,
  '/api/admin/axiom/ingest': axiomRadar,
  '/api/admin/axiom/settings': axiomRadar,
  '/api/admin/axiom/bot': axiomBot,
  '/api/admin/axiom/bot/sync': axiomBot,
  '/api/admin/axiom/bot/settings': axiomBot,
  '/api/admin/axiom/bot/command': axiomBot,
  '/api/admin/axiom/host': axiomHost,
  '/api/admin/axiom/host/sync': axiomHost,
  '/api/admin/axiom/host/command': axiomHost,
  '/api/excel-assist': excelAssist,
  '/api/pc-images': pcImages,
  '/api/pc-images/sync': pcImages,
  '/api/sports-desk': sportsDesk,
  '/api/squad-studio': squadStudio,
  '/api/squad-studio/sync': squadStudio,
  '/api/tiktok': tiktok,
  '/api/tiktok/sync': tiktok,
}

export async function handleApi(request: Request, env: Env) {
  const pathname = new URL(request.url).pathname
  const route = routes[pathname] ?? (pathname === '/api/genealogy' || pathname.startsWith('/api/genealogy/') ? genealogy : undefined)
  if (!route) return json({ error: 'Not found.' }, 404)
  try {
    return await route(request, env)
  } catch (error) {
    if (error instanceof HttpError) return json({ error: error.message }, error.status)
    if (error instanceof z.ZodError || error instanceof SyntaxError) return json({ error: 'Please check your input and try again.' }, 400)
    const status = typeof error === 'object' && error && 'status' in error ? Number(error.status) : 0
    if (status === 429) return json({ error: 'The service is receiving too many requests. Please wait a moment and retry.' }, 429)
    console.error('API failure', new URL(request.url).pathname, error)
    return json({ error: 'The service is unavailable right now. Please try again shortly.' }, 503)
  }
}
