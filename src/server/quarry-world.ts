import { z } from 'zod'
import type { Env } from './env.js'
import { COMPANY_MAX_MEMBERS, companyMessage, companyNameSchema, companyTagSchema, nextOwner, type CompanyRow, type MemberRow } from '../lib/quarry-company.js'
import { advance, buy, deliver, DEFAULT_ECONOMY, parseLedger, RAW_COUNT, sell, UNITS, view, type Economy, type Ledger, type UnitId } from '../lib/quarry-plant.js'
import { economyOf } from '../lib/quarry-tuning.js'
import { readQuarryTuning } from './quarry-settings.js'

type DurableState = { blockConcurrencyWhile<T>(callback: () => Promise<T>): Promise<T> }
type ServerSocket = WebSocket & { accept(): void }

declare const WebSocketPair: { new (): { 0: WebSocket; 1: ServerSocket } }

export type QuarryIdentity = { key: string; name: string; member: boolean }

const BRICK_RECORD = 1028
// compressed brick batches arrive base64 in a text frame (some proxies drop client binary frames); 96 bricks deflate to
// well under this
const BRICK_TEXT_LIMIT = 400_000
const BRICK_COUNT = 128 * 16 * 128
const MACHINE_LIMIT = 64
const STATE_LIMIT = 24 * 1024
const BRICKS_PER_SECOND = 1500
const FLUSH_MS = 4000
const RETURN_AFTER_S = 3600
const JOIN_BATCH = 256
// tyre and track imprints: 64 x 64-texel tiles (8 m) of height and compaction, 64 x 64 of them over the site. Each
// arrives compressed on its own (u32 index, u32 length, deflate-raw bytes) and is stored and forwarded as it came.
const IMPRINT_TILES = 64 * 64
const IMPRINT_TILE_BYTES = 64 * 64 * 2
const IMPRINT_TEXT_LIMIT = 600_000
const IMPRINTS_PER_SECOND = 40
const IMPRINT_JOIN_BATCH = 48

export const identitySchema = z.object({ key: z.string().regex(/^(member:[A-Za-z0-9-]{1,64}|guest:[A-Za-z0-9]{12,64})$/), name: z.string().min(1).max(40), member: z.boolean() })
const stateMessage = z.object({ t: z.literal('s'), d: z.string().max(STATE_LIMIT) })
const brickMessage = z.object({ t: z.literal('b'), d: z.string().max(BRICK_TEXT_LIMIT).regex(/^[A-Za-z0-9+/]*={0,2}$/) })
const imprintMessage = z.object({ t: z.literal('i'), d: z.string().min(1).max(IMPRINT_TEXT_LIMIT).regex(/^[A-Za-z0-9+/]*={0,2}$/) })
const chatMessage = z.object({ t: z.literal('c'), text: z.string().max(400) })
const CHAT_LIMIT = 200
const CHAT_HISTORY = 40
const CHAT_BURST = 5
const CHAT_REFILL_MS = 2000
const deliverMessage = z.object({ t: z.literal('d'), m: z.number().int().min(0).max(RAW_COUNT - 1), v: z.number().positive().max(40) })
const sellMessage = z.object({ t: z.literal('sell') })
const buyMessage = z.object({ t: z.literal('buy'), u: z.enum(UNITS.map(u => u.id) as [UnitId, ...UnitId[]]), lvl: z.number().int().min(1).max(99) })
const companyChatMessage = z.object({ t: z.literal('cc'), text: z.string().max(400) })
// a worker can't tip more than a loaded haul truck at once, nor keep it up faster than about a load every 40 s
const DELIVER_BURST = 60
const FIXTURE_BURST = 20
const DELIVER_PER_S = 0.6
const PLANT_TICK_MS = 10_000
const lineNumber = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i

type Player = QuarryIdentity & { socket: ServerSocket; joined: number; tokens: number; refilled: number; chatTokens: number; chatAt: number; haul: number; haulAt: number; fixtures: number; fixturesAt: number; imprints?: number; imprintsAt?: number }
export type ChatLine = { name: string; text: string; at: number; member: boolean }
type Account = { key: string; name: string; lastSeen: number }

async function deflate(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'))
  return new Response(stream).arrayBuffer()
}

function base64Bytes(text: string): Uint8Array<ArrayBuffer> {
  const raw = atob(text)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i)
  return out
}

function bytesBase64(bytes: Uint8Array) {
  let raw = ''
  for (let i = 0; i < bytes.length; i += 0x8000) raw += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(raw)
}

/** Splits an imprint packet into its tiles, or null when any record is malformed (index, length or tile size). */
export async function imprintTiles(packet: Uint8Array<ArrayBuffer>) {
  const view = new DataView(packet.buffer, packet.byteOffset, packet.byteLength)
  const tiles: Array<[number, Uint8Array<ArrayBuffer>]> = []
  let at = 0
  while (at < packet.byteLength) {
    if (at + 8 > packet.byteLength) return null
    const idx = view.getUint32(at, true)
    const length = view.getUint32(at + 4, true)
    if (idx >= IMPRINT_TILES || length === 0 || at + 8 + length > packet.byteLength) return null
    const data = packet.slice(at + 8, at + 8 + length)
    try {
      if ((await inflate(data, IMPRINT_TILE_BYTES)).byteLength !== IMPRINT_TILE_BYTES) return null
    } catch {
      return null
    }
    tiles.push([idx, data])
    at += 8 + length
  }
  return tiles.length ? tiles : null
}

async function inflate(packet: Uint8Array<ArrayBuffer>, limit: number) {
  const stream = new Blob([packet]).stream().pipeThrough(new DecompressionStream('deflate-raw'))
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > limit) { await reader.cancel(); throw new Error('too large') }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let offset = 0
  for (const part of parts) { out.set(part, offset); offset += part.byteLength }
  return out
}

/** Bump when the engine's starting terrain or machine list changes: generation 2 is the open-land start. */
export const WORLD_GENERATION = 2

/** Bump when the starting machine positions change but the terrain does not: clears only the saved machine poses and owners, once. */
export const MACHINE_LAYOUT = 2

/** The machine-pose fields of an `M` state line, rewritten as the `T` (restore) line a joining client applies. */
/** A chat line as players may send it: one line of printable text, trimmed and capped, or null when nothing is left. */
export function cleanChat(text: string) {
  const clean = text.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHAT_LIMIT)
  return clean || null
}

/** Tunnel fixtures (`U kind x y z yaw`: 0 ground-support arch, 1 arch with a mine lamp) kept for the whole world. */
export const FIXTURE_LIMIT = 8000
export function fixtureLine(line: string) {
  const f = line.trim().split(/\s+/)
  if (f.length !== 6 || f[0] !== 'U' || !f.slice(1).every(value => lineNumber.test(value))) return null
  const [kind, x, y, z, yaw] = f.slice(1).map(Number)
  if ((kind !== 0 && kind !== 1) || Math.abs(x) > 256 || Math.abs(z) > 256 || y < -40 || y > 90 || Math.abs(yaw) > 7) return null
  return { key: `${Math.round(x * 2)},${Math.round(y * 2)},${Math.round(z * 2)}`, line: `U ${kind} ${x.toFixed(2)} ${y.toFixed(2)} ${z.toFixed(2)} ${yaw.toFixed(3)}` }
}

export function restoreLine(line: string) {
  const f = line.trim().split(/\s+/)
  if (f.length !== 28 || f[0] !== 'M') return null
  return ['T', ...f.slice(1, 15), f[22], f[23], f[24]].join(' ')
}

/**
 * One shared quarry for everyone. Clients simulate the world themselves; this object relays their state lines,
 * decides the host (the client that runs the crew and unclaimed machines), owns the list of who has which machine,
 * and keeps the dug and built terrain as 8x8x8-voxel bricks so the pit stays as players left it, and the tyre and
 * track ruts as 8 m imprint tiles so everyone sees the same tracks.
 * Saved state lives in D1 (`quarry_bricks`, `quarry_imprints`, `quarry_machines`, `quarry_accounts`); memory only caches it.
 */
export class QuarryWorld {
  private readonly players = new Map<string, Player>()
  private eco: Economy = DEFAULT_ECONOMY
  private ecoAt = 0
  private readonly accounts = new Map<string, Account>()
  private readonly owners = new Map<number, string>()
  private readonly poses = new Map<number, string>()
  private readonly bricks = new Map<number, Uint8Array>()
  private readonly imprints = new Map<number, Uint8Array>()
  private readonly dirtyImprints = new Set<number>()
  private readonly chat: ChatLine[] = []
  private readonly dirtyBricks = new Set<number>()
  private readonly fixtures = new Map<string, string>()
  private readonly dirtyFixtures = new Set<string>()
  private readonly dirtyPoses = new Set<number>()
  private readonly dirtyAccounts = new Set<string>()
  private dirtyOwners = false
  private readonly companies = new Map<number, CompanyRow>()
  private readonly members = new Map<string, MemberRow>()
  private readonly ledgers = new Map<string, Ledger>()
  private readonly ledgerLoads = new Map<string, Promise<Ledger>>()
  private readonly dirtyLedgers = new Set<string>()
  private readonly dirtyMembers = new Set<string>()
  private plantTimer: ReturnType<typeof setTimeout> | null = null
  private host = ''
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private loaded: Promise<void>

  constructor(state: DurableState, private readonly env: Env) {
    this.loaded = state.blockConcurrencyWhile(() => this.load())
  }

  private async tables() {
    await this.env.DB.batch([
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_bricks (idx INTEGER PRIMARY KEY, data BLOB NOT NULL, updated_at INTEGER NOT NULL)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_imprints (idx INTEGER PRIMARY KEY, data BLOB NOT NULL, updated_at INTEGER NOT NULL)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_machines (idx INTEGER PRIMARY KEY, owner TEXT, pose TEXT, updated_at INTEGER NOT NULL)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_accounts (key TEXT PRIMARY KEY, name TEXT NOT NULL, last_seen INTEGER NOT NULL)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_companies (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL UNIQUE COLLATE NOCASE, tag TEXT NOT NULL UNIQUE, owner TEXT NOT NULL, created_at INTEGER NOT NULL, earned REAL NOT NULL DEFAULT 0)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_company_members (key TEXT PRIMARY KEY, company_id INTEGER NOT NULL, role TEXT NOT NULL, joined_at INTEGER NOT NULL, contributed REAL NOT NULL DEFAULT 0)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_fixtures (key TEXT PRIMARY KEY, line TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_ledgers (owner TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
    ])
  }

  private async load() {
    await this.tables()
    await this.resetOnNewGeneration()
    const accounts = await this.env.DB.prepare('SELECT key, name, last_seen FROM quarry_accounts').all<{ key: string; name: string; last_seen: number }>()
    for (const row of accounts.results) this.accounts.set(row.key, { key: row.key, name: row.name, lastSeen: row.last_seen })
    const companies = await this.env.DB.prepare('SELECT id, name, tag, owner, created_at, earned FROM quarry_companies').all<{ id: number; name: string; tag: string; owner: string; created_at: number; earned: number }>()
    for (const row of companies.results) this.companies.set(row.id, { id: row.id, name: row.name, tag: row.tag, owner: row.owner, createdAt: row.created_at, earned: row.earned })
    const members = await this.env.DB.prepare('SELECT key, company_id, role, joined_at, contributed FROM quarry_company_members').all<{ key: string; company_id: number; role: string; joined_at: number; contributed: number }>()
    for (const row of members.results) {
      if (this.companies.has(row.company_id)) this.members.set(row.key, { key: row.key, company: row.company_id, role: row.role === 'owner' ? 'owner' : 'member', joinedAt: row.joined_at, contributed: row.contributed })
    }
    const machines = await this.env.DB.prepare('SELECT idx, owner, pose FROM quarry_machines').all<{ idx: number; owner: string | null; pose: string | null }>()
    for (const row of machines.results) {
      if (row.owner) this.owners.set(row.idx, row.owner)
      if (row.pose) this.poses.set(row.idx, row.pose)
    }
    const fixtures = await this.env.DB.prepare('SELECT key, line FROM quarry_fixtures').all<{ key: string; line: string }>()
    for (const row of fixtures.results) this.fixtures.set(row.key, row.line)
    let after = -1
    for (;;) {
      const page = await this.env.DB.prepare('SELECT idx, data FROM quarry_bricks WHERE idx > ? ORDER BY idx LIMIT 500').bind(after).all<{ idx: number; data: ArrayBuffer | number[] }>()
      for (const row of page.results) {
        const data = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data)
        if (data.byteLength === BRICK_RECORD - 4) this.bricks.set(row.idx, data)
        after = row.idx
      }
      if (page.results.length < 500) break
    }
    after = -1
    for (;;) {
      const page = await this.env.DB.prepare('SELECT idx, data FROM quarry_imprints WHERE idx > ? ORDER BY idx LIMIT 500').bind(after).all<{ idx: number; data: ArrayBuffer | number[] }>()
      for (const row of page.results) {
        const data = row.data instanceof ArrayBuffer ? new Uint8Array(row.data) : new Uint8Array(row.data)
        if (row.idx >= 0 && row.idx < IMPRINT_TILES && data.byteLength > 0) this.imprints.set(row.idx, data)
        after = row.idx
      }
      if (page.results.length < 500) break
    }
  }

  /** A new world layout (WORLD_GENERATION) makes the saved bricks and machine poses meaningless, so they are cleared once. */
  private async resetOnNewGeneration() {
    await this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)').run()
    const row = await this.env.DB.prepare("SELECT value FROM quarry_settings WHERE key = 'world-generation'").first<{ value: string }>()
    if (row?.value === String(WORLD_GENERATION)) return this.resetOnNewMachineLayout()
    await this.env.DB.batch([
      this.env.DB.prepare('DELETE FROM quarry_bricks'),
      this.env.DB.prepare('DELETE FROM quarry_imprints'),
      this.env.DB.prepare('DELETE FROM quarry_machines'),
      this.env.DB.prepare('DELETE FROM quarry_fixtures'),
      this.env.DB.prepare("INSERT INTO quarry_settings (key, value, updated_at) VALUES ('world-generation', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(String(WORLD_GENERATION), Date.now()),
    ])
    await this.resetOnNewMachineLayout()
  }

  private async resetOnNewMachineLayout() {
    const row = await this.env.DB.prepare("SELECT value FROM quarry_settings WHERE key = 'machine-layout'").first<{ value: string }>()
    if (row?.value === String(MACHINE_LAYOUT)) return
    await this.env.DB.batch([
      this.env.DB.prepare('DELETE FROM quarry_machines'),
      this.env.DB.prepare("INSERT INTO quarry_settings (key, value, updated_at) VALUES ('machine-layout', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at").bind(String(MACHINE_LAYOUT), Date.now()),
    ])
  }

  async fetch(request: Request) {
    await this.loaded
    const path = new URL(request.url).pathname
    if (path === '/status') {
      return Response.json({ online: this.players.size, bricks: this.bricks.size, imprints: this.imprints.size }, { headers: { 'cache-control': 'no-store' } })
    }
    if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response('Expected a WebSocket upgrade.', { status: 426 })
    let identity: QuarryIdentity
    try {
      identity = identitySchema.parse(JSON.parse(request.headers.get('x-quarry-identity') ?? ''))
    } catch {
      return new Response('Missing identity.', { status: 400 })
    }
    const pair = new WebSocketPair()
    const client = pair[0]
    const server = pair[1]
    server.accept()
    this.join(server, identity)
    return new Response(null, { status: 101, webSocket: client } as ResponseInit & { webSocket: WebSocket })
  }

  private join(socket: ServerSocket, identity: QuarryIdentity) {
    const previous = this.players.get(identity.key)
    if (previous) {
      this.players.delete(identity.key)
      try { previous.socket.close(4000, 'Opened in another tab') } catch { /* gone */ }
    }
    const now = Date.now()
    const player: Player = { ...identity, socket, joined: now, tokens: BRICKS_PER_SECOND, refilled: now, chatTokens: CHAT_BURST, chatAt: now, haul: DELIVER_BURST, haulAt: now, fixtures: FIXTURE_BURST, fixturesAt: now, imprints: IMPRINTS_PER_SECOND * 2, imprintsAt: now }
    this.players.set(identity.key, player)
    this.accounts.set(identity.key, { key: identity.key, name: identity.name, lastSeen: now })
    this.dirtyAccounts.add(identity.key)
    if (!this.host || !this.players.has(this.host)) this.host = identity.key

    const restore = [...this.poses.values()]
      .map(line => restoreLine(line))
      .filter((line): line is string => line !== null)
      .concat([...this.fixtures.values()])
      .join('\n')
    this.send(player, { t: 'hello', you: identity.key, host: this.host, accounts: this.accountList(), owners: this.ownerMap(), restore, chat: this.chat })
    // tracks after the terrain: a brick clears the imprints on it, so the tiles must land on top
    void this.sendBricks(player).then(() => this.sendImprints(player))
    this.broadcast({ t: 'roster', host: this.host, accounts: this.accountList() }, identity.key)
    this.sendCompany(player)
    void this.sendPlant(player)
    this.schedulePlant()

    socket.addEventListener('message', event => { void this.onMessage(player, event.data as string | ArrayBuffer | Blob) })
    const closed = () => this.leave(player)
    socket.addEventListener('close', closed)
    socket.addEventListener('error', closed)
    this.scheduleFlush()
  }

  private leave(player: Player) {
    if (this.players.get(player.key) !== player) return
    this.players.delete(player.key)
    const account = this.accounts.get(player.key)
    if (account) { account.lastSeen = Date.now(); this.dirtyAccounts.add(player.key) }
    if (this.host === player.key) {
      const next = [...this.players.values()].sort((a, b) => a.joined - b.joined)[0]
      this.host = next?.key ?? ''
    }
    if (!player.member) this.ledgers.delete(`g:${player.key}`)
    this.broadcast({ t: 'left', key: player.key })
    this.broadcast({ t: 'roster', host: this.host, accounts: this.accountList() })
    void this.flush()
  }

  /** Everyone who is here, plus anyone who still owns a machine (with how long they have been away). */
  private accountList() {
    const now = Date.now()
    const keys = new Set<string>([...this.players.keys(), ...this.owners.values()])
    return [...keys].map(key => {
      const account = this.accounts.get(key)
      const online = this.players.has(key)
      const company = this.companyOf(key)
      return { key, name: account?.name ?? 'Worker', online, offline: online ? 0 : Math.round((now - (account?.lastSeen ?? now)) / 1000), tag: company?.tag ?? '' }
    })
  }

  private ownerMap() {
    const map: Record<string, string> = {}
    for (const [idx, key] of this.owners) map[String(idx)] = key
    return map
  }

  private async sendBricks(player: Player) {
    const entries = [...this.bricks.entries()]
    for (let start = 0; start < entries.length; start += JOIN_BATCH) {
      if (this.players.get(player.key) !== player) return
      const batch = entries.slice(start, start + JOIN_BATCH)
      const bytes = new Uint8Array(batch.length * BRICK_RECORD)
      batch.forEach(([idx, data], k) => {
        new DataView(bytes.buffer).setUint32(k * BRICK_RECORD, idx, true)
        bytes.set(data, k * BRICK_RECORD + 4)
      })
      try { player.socket.send(await deflate(bytes)) } catch { return }
    }
  }

  private async sendImprints(player: Player) {
    const entries = [...this.imprints.entries()]
    for (let start = 0; start < entries.length; start += IMPRINT_JOIN_BATCH) {
      if (this.players.get(player.key) !== player) return
      const batch = entries.slice(start, start + IMPRINT_JOIN_BATCH)
      const size = batch.reduce((sum, [, data]) => sum + 8 + data.byteLength, 0)
      const bytes = new Uint8Array(size)
      const view = new DataView(bytes.buffer)
      let at = 0
      for (const [idx, data] of batch) {
        view.setUint32(at, idx, true)
        view.setUint32(at + 4, data.byteLength, true)
        bytes.set(data, at + 8)
        at += 8 + data.byteLength
      }
      this.send(player, { t: 'i', d: bytesBase64(bytes) })
    }
  }

  private async onImprints(player: Player, text: string) {
    const now = Date.now()
    player.imprints = Math.min(IMPRINTS_PER_SECOND * 2, (player.imprints ?? 0) + ((now - (player.imprintsAt ?? now)) / 1000) * IMPRINTS_PER_SECOND)
    player.imprintsAt = now
    if (player.imprints <= 0) return
    const tiles = await imprintTiles(base64Bytes(text))
    if (!tiles) return
    player.imprints -= tiles.length
    for (const [idx, data] of tiles) {
      this.imprints.set(idx, data)
      this.dirtyImprints.add(idx)
    }
    this.broadcast({ t: 'i', d: text }, player.key)
    this.scheduleFlush()
  }

  private async onMessage(player: Player, data: string | ArrayBuffer | Blob) {
    if (this.players.get(player.key) !== player) return
    if (typeof data !== 'string') {
      // binary frames arrive as ArrayBuffer or Blob depending on the runtime
      await this.onBricks(player, new Uint8Array(data instanceof ArrayBuffer ? data : await data.arrayBuffer()))
      return
    }
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return
    }
    const bricks = brickMessage.safeParse(parsed)
    if (bricks.success) {
      await this.onBricks(player, base64Bytes(bricks.data.d))
      return
    }
    const imprints = imprintMessage.safeParse(parsed)
    if (imprints.success) {
      await this.onImprints(player, imprints.data.d)
      return
    }
    const chat = chatMessage.safeParse(parsed)
    if (chat.success) {
      this.onChat(player, chat.data.text)
      return
    }
    if (await this.onPlantMessage(player, parsed)) return
    const state = stateMessage.safeParse(parsed)
    if (!state.success) return
    const message = state.data
    const relay: string[] = []
    for (const raw of message.d.split('\n')) {
      const line = raw.trim()
      if (!line) continue
      const fields = line.split(' ')
      if (!['P', 'L', 'M', 'N', 'E', 'U'].includes(fields[0]) || fields.length > 30) continue
      if (fields[0] === 'U') {
        const fixture = fixtureLine(line)
        if (!fixture || !this.takeFixtureToken(player)) continue
        if (!this.fixtures.has(fixture.key) && this.fixtures.size >= FIXTURE_LIMIT) continue
        this.fixtures.set(fixture.key, fixture.line)
        this.dirtyFixtures.add(fixture.key)
        relay.push(fixture.line)
        continue
      }
      if (fields[0] === 'E') { this.onEvent(player, fields[1], Number(fields[2])); continue }
      if (!fields.slice(1).every(value => lineNumber.test(value))) continue
      if (fields[0] === 'N' && player.key !== this.host) continue
      if (fields[0] === 'M') {
        const idx = Number(fields[1])
        if (!Number.isInteger(idx) || idx < 0 || idx >= MACHINE_LIMIT || fields.length !== 28) continue
        const owner = this.owners.get(idx)
        if (owner && owner !== player.key && this.players.has(owner)) continue
        if (fields[27] !== '2') { this.poses.set(idx, line); this.dirtyPoses.add(idx) }
      }
      relay.push(line)
    }
    if (relay.length) this.broadcast({ t: 's', from: player.key, d: relay.join('\n') }, player.key)
    this.scheduleFlush()
  }

  private takeFixtureToken(player: Player) {
    const now = Date.now()
    player.fixtures = Math.min(FIXTURE_BURST, player.fixtures + (now - player.fixturesAt) / 1000)
    player.fixturesAt = now
    if (player.fixtures < 1) return false
    player.fixtures -= 1
    return true
  }

  private onChat(player: Player, raw: string) {
    const text = cleanChat(raw)
    if (!text) return
    const now = Date.now()
    player.chatTokens = Math.min(CHAT_BURST, player.chatTokens + (now - player.chatAt) / CHAT_REFILL_MS)
    player.chatAt = now
    if (player.chatTokens < 1) {
      this.send(player, { t: 'note', text: 'Slow down: chat messages are limited to one every two seconds.' })
      return
    }
    player.chatTokens -= 1
    const line: ChatLine = { name: player.name, text, at: now, member: player.member }
    this.chat.push(line)
    if (this.chat.length > CHAT_HISTORY) this.chat.splice(0, this.chat.length - CHAT_HISTORY)
    this.broadcast({ t: 'c', ...line })
  }

  private onEvent(player: Player, kind: string | undefined, idx: number) {
    if (!Number.isInteger(idx) || idx < 0 || idx >= MACHINE_LIMIT) return
    const owner = this.owners.get(idx)
    if (kind === 'claim') {
      if (!owner) { this.owners.set(idx, player.key); this.dirtyOwners = true }
      this.broadcast({ t: 'owners', owners: this.ownerMap(), accounts: this.accountList(), host: this.host })
      return
    }
    if (kind !== 'release' || !owner) return
    const ownerAway = !this.players.has(owner) && Date.now() - (this.accounts.get(owner)?.lastSeen ?? 0) >= RETURN_AFTER_S * 1000
    if (owner === player.key || (player.key === this.host && ownerAway)) {
      this.owners.delete(idx)
      this.dirtyOwners = true
      this.broadcast({ t: 'owners', owners: this.ownerMap(), accounts: this.accountList(), host: this.host })
    }
  }

  private async onBricks(player: Player, packet: Uint8Array<ArrayBuffer>) {
    const now = Date.now()
    player.tokens = Math.min(BRICKS_PER_SECOND * 2, player.tokens + ((now - player.refilled) / 1000) * BRICKS_PER_SECOND)
    player.refilled = now
    let bytes: Uint8Array
    try {
      bytes = await inflate(packet, 512 * BRICK_RECORD)
    } catch {
      return
    }
    if (bytes.byteLength === 0 || bytes.byteLength % BRICK_RECORD !== 0) return
    const count = bytes.byteLength / BRICK_RECORD
    if (player.tokens <= 0) return
    player.tokens -= count
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    for (let k = 0; k < count; k++) {
      const idx = view.getUint32(k * BRICK_RECORD, true)
      if (idx >= BRICK_COUNT) return
    }
    for (let k = 0; k < count; k++) {
      const idx = view.getUint32(k * BRICK_RECORD, true)
      this.bricks.set(idx, bytes.slice(k * BRICK_RECORD + 4, (k + 1) * BRICK_RECORD))
      this.dirtyBricks.add(idx)
    }
    for (const other of this.players.values()) {
      if (other.key === player.key) continue
      try { other.socket.send(packet) } catch { /* closing */ }
    }
    this.scheduleFlush()
  }

  // ---------------------------------------------------------------- companies and the processing plant
  private companyOf(key: string) {
    const member = this.members.get(key)
    return member ? this.companies.get(member.company) ?? null : null
  }

  /** Whose stockpile a player's loads go to: their company's, their own (signed in) or a guest's for this visit. */
  private ledgerKey(player: Pick<Player, 'key' | 'member'>) {
    const company = this.companyOf(player.key)
    if (company) return `c:${company.id}`
    return player.member ? `u:${player.key}` : `g:${player.key}`
  }

  private ledger(owner: string): Promise<Ledger> {
    const cached = this.ledgers.get(owner)
    if (cached) return Promise.resolve(cached)
    let loading = this.ledgerLoads.get(owner)
    if (!loading) {
      loading = (async () => {
        const row = owner.startsWith('g:') ? null : await this.env.DB.prepare('SELECT state FROM quarry_ledgers WHERE owner = ?').bind(owner).first<{ state: string }>()
        const ledger = this.ledgers.get(owner) ?? parseLedger(row?.state, Date.now())
        this.ledgers.set(owner, ledger)
        this.ledgerLoads.delete(owner)
        return ledger
      })()
      this.ledgerLoads.set(owner, loading)
    }
    return loading
  }

  private markLedger(owner: string) {
    if (!owner.startsWith('g:')) this.dirtyLedgers.add(owner)
    this.scheduleFlush()
  }

  private playersOn(owner: string) {
    return [...this.players.values()].filter(p => this.ledgerKey(p) === owner)
  }

  /** The owner's plant numbers from the admin console, re-read at most once a minute. */
  private async economy() {
    if (Date.now() - this.ecoAt < 60_000) return this.eco
    this.ecoAt = Date.now()
    try { this.eco = economyOf((await readQuarryTuning(this.env)).tuning) } catch { /* keep the last numbers */ }
    return this.eco
  }

  private async sendPlant(player: Player, xp = 0, note?: string) {
    const owner = this.ledgerKey(player)
    const ledger = await this.ledger(owner)
    const eco = await this.economy()
    if (this.players.get(player.key) !== player) return
    this.send(player, { t: 'pl', plant: view(ledger, Date.now(), eco), xp, note, shared: owner.startsWith('c:') })
  }

  private async refreshPlant(owner: string, note?: string) {
    for (const p of this.playersOn(owner)) await this.sendPlant(p, 0, note)
  }

  private schedulePlant() {
    this.plantTimer ??= setTimeout(() => { this.plantTimer = null; void this.plantTick() }, PLANT_TICK_MS)
  }

  /** Every 10 s while anyone is here: run each stockpile that has a worker on site and share the Conveyors XP. */
  private async plantTick() {
    if (!this.players.size) return
    const now = Date.now()
    const owners = new Set([...this.players.values()].map(p => this.ledgerKey(p)))
    const eco = await this.economy()
    for (const owner of owners) {
      const ledger = await this.ledger(owner)
      const done = advance(ledger, now, eco)
      if (done > 0) this.markLedger(owner)
      const crew = this.playersOn(owner)
      const xp = crew.length ? done / crew.length : 0
      for (const p of crew) this.send(p, { t: 'pl', plant: view(ledger, now, eco), xp, shared: owner.startsWith('c:') })
    }
    this.schedulePlant()
  }

  private sendCompany(player: Player) {
    const company = this.companyOf(player.key)
    if (!company) { this.send(player, { t: 'co', company: null }); return }
    const roster = [...this.members.values()]
      .filter(m => m.company === company.id)
      .sort((a, b) => (a.role === 'owner' ? -1 : 0) - (b.role === 'owner' ? -1 : 0) || a.joinedAt - b.joinedAt)
      .map(m => ({ key: m.key, name: this.accounts.get(m.key)?.name ?? 'Worker', role: m.role, online: this.players.has(m.key), contributed: Math.round(m.contributed * 10) / 10 }))
    this.send(player, { t: 'co', company: { id: company.id, name: company.name, tag: company.tag, owner: company.owner, you: player.key, members: roster } })
  }

  private companyChanged(id: number, alsoKeys: string[] = []) {
    const keys = new Set([...[...this.members.values()].filter(m => m.company === id).map(m => m.key), ...alsoKeys])
    for (const key of keys) {
      const p = this.players.get(key)
      if (p) { this.sendCompany(p); void this.sendPlant(p) }
    }
    this.broadcast({ t: 'roster', host: this.host, accounts: this.accountList() })
  }

  private companyList() {
    return [...this.companies.values()]
      .map(c => ({ name: c.name, tag: c.tag, members: [...this.members.values()].filter(m => m.company === c.id).length, earned: Math.round(this.ledgers.get(`c:${c.id}`)?.earned ?? c.earned) }))
      .sort((a, b) => b.earned - a.earned)
      .slice(0, 50)
  }

  private async onCompany(player: Player, msg: z.infer<typeof companyMessage>) {
    const note = (text: string) => this.send(player, { t: 'note', text })
    if (msg.op === 'list') { this.send(player, { t: 'cos', list: this.companyList() }); return }
    if (!player.member) { note('Sign in to the library to start or join a company.'); return }
    const mine = this.members.get(player.key)
    const now = Date.now()
    if (msg.op === 'create') {
      if (mine) { note('Leave your company before starting a new one.'); return }
      const name = companyNameSchema.safeParse(msg.name)
      const tag = companyTagSchema.safeParse(msg.tag)
      if (!name.success) { note('Company names are 3 to 24 letters, numbers and spaces.'); return }
      if (!tag.success) { note('Tags are 2 to 4 letters or numbers.'); return }
      const clash = [...this.companies.values()].find(c => c.name.toLowerCase() === name.data.toLowerCase() || c.tag === tag.data)
      if (clash) { note(clash.tag === tag.data ? `The tag ${tag.data} is taken.` : 'That company name is taken.'); return }
      const row = await this.env.DB.prepare('INSERT INTO quarry_companies (name, tag, owner, created_at, earned) VALUES (?, ?, ?, ?, 0) RETURNING id').bind(name.data, tag.data, player.key, now).first<{ id: number }>()
      if (!row) { note('The company could not be created. Try again.'); return }
      this.companies.set(row.id, { id: row.id, name: name.data, tag: tag.data, owner: player.key, createdAt: now, earned: 0 })
      this.members.set(player.key, { key: player.key, company: row.id, role: 'owner', joinedAt: now, contributed: 0 })
      await this.env.DB.prepare('INSERT INTO quarry_company_members (key, company_id, role, joined_at, contributed) VALUES (?, ?, ?, ?, 0) ON CONFLICT(key) DO UPDATE SET company_id = excluded.company_id, role = excluded.role, joined_at = excluded.joined_at, contributed = 0').bind(player.key, row.id, 'owner', now).run()
      this.companyChanged(row.id)
      note(`${name.data} [${tag.data}] is open. Others join with the tag ${tag.data}.`)
      return
    }
    if (msg.op === 'join') {
      if (mine) { note('Leave your company first.'); return }
      const tag = companyTagSchema.safeParse(msg.tag)
      const company = tag.success ? [...this.companies.values()].find(c => c.tag === tag.data) : undefined
      if (!company) { note('No company has that tag.'); return }
      if ([...this.members.values()].filter(m => m.company === company.id).length >= COMPANY_MAX_MEMBERS) { note(`${company.name} is full (${COMPANY_MAX_MEMBERS} workers).`); return }
      this.members.set(player.key, { key: player.key, company: company.id, role: 'member', joinedAt: now, contributed: 0 })
      await this.env.DB.prepare('INSERT INTO quarry_company_members (key, company_id, role, joined_at, contributed) VALUES (?, ?, ?, ?, 0) ON CONFLICT(key) DO UPDATE SET company_id = excluded.company_id, role = excluded.role, joined_at = excluded.joined_at, contributed = 0').bind(player.key, company.id, 'member', now).run()
      this.companyChanged(company.id)
      this.companyBroadcast(company.id, `${player.name} joined ${company.name}.`)
      return
    }
    if (!mine) { note('You are not in a company.'); return }
    const company = this.companies.get(mine.company)
    if (!company) return
    if (msg.op === 'kick') {
      if (mine.role !== 'owner') { note('Only the company owner can remove workers.'); return }
      const target = this.members.get(msg.key)
      if (!target || target.company !== company.id || target.key === player.key) { note('That worker is not in your company.'); return }
      await this.removeMember(company, target.key)
      this.companyBroadcast(company.id, `${this.accounts.get(target.key)?.name ?? 'A worker'} was removed from ${company.name}.`)
      const gone = this.players.get(target.key)
      if (gone) this.send(gone, { t: 'note', text: `You were removed from ${company.name}.` })
      return
    }
    await this.removeMember(company, player.key)
    note(`You left ${company.name}. Your loads go to your own stockpile again.`)
    if (this.companies.has(company.id)) this.companyBroadcast(company.id, `${player.name} left ${company.name}.`)
  }

  private async removeMember(company: CompanyRow, key: string) {
    const roster = [...this.members.values()].filter(m => m.company === company.id)
    this.members.delete(key)
    this.dirtyMembers.delete(key)
    const statements = [this.env.DB.prepare('DELETE FROM quarry_company_members WHERE key = ?').bind(key)]
    if (company.owner === key) {
      const next = nextOwner(roster, key)
      if (next) {
        company.owner = next.key
        next.role = 'owner'
        statements.push(this.env.DB.prepare("UPDATE quarry_company_members SET role = 'owner' WHERE key = ?").bind(next.key))
        statements.push(this.env.DB.prepare('UPDATE quarry_companies SET owner = ? WHERE id = ?').bind(next.key, company.id))
      } else {
        this.companies.delete(company.id)
        this.ledgers.delete(`c:${company.id}`)
        this.dirtyLedgers.delete(`c:${company.id}`)
        statements.push(this.env.DB.prepare('DELETE FROM quarry_companies WHERE id = ?').bind(company.id))
        statements.push(this.env.DB.prepare('DELETE FROM quarry_ledgers WHERE owner = ?').bind(`c:${company.id}`))
      }
    }
    await this.env.DB.batch(statements)
    this.companyChanged(company.id, [key])
  }

  private companyBroadcast(id: number, text: string) {
    for (const m of this.members.values()) {
      if (m.company !== id) continue
      const p = this.players.get(m.key)
      if (p) this.send(p, { t: 'cc', name: '', text, at: Date.now() })
    }
  }

  private async onPlantMessage(player: Player, parsed: unknown) {
    const now = Date.now()
    const delivered = deliverMessage.safeParse(parsed)
    if (delivered.success) {
      player.haul = Math.min(DELIVER_BURST, player.haul + ((now - player.haulAt) / 1000) * DELIVER_PER_S)
      player.haulAt = now
      const v = Math.min(delivered.data.v, player.haul)
      if (v <= 0) return true
      player.haul -= v
      const owner = this.ledgerKey(player)
      const ledger = await this.ledger(owner)
      advance(ledger, now, await this.economy())
      deliver(ledger, delivered.data.m, v)
      this.markLedger(owner)
      const member = this.members.get(player.key)
      if (member) { member.contributed += v; this.dirtyMembers.add(player.key) }
      await this.refreshPlant(owner)
      return true
    }
    if (sellMessage.safeParse(parsed).success) {
      const owner = this.ledgerKey(player)
      const ledger = await this.ledger(owner)
      const eco = await this.economy()
      advance(ledger, now, eco)
      const value = sell(ledger, now, eco)
      this.markLedger(owner)
      const company = this.companyOf(player.key)
      if (company) { company.earned = ledger.earned; if (value > 0) this.companyBroadcast(company.id, `${player.name} sold the plant's output for $${value.toLocaleString('en-US')}.`) }
      await this.refreshPlant(owner, value > 0 ? `Sold for $${value.toLocaleString('en-US')}.` : 'Nothing to sell yet: the plant is still working through the stockpile.')
      return true
    }
    const bought = buyMessage.safeParse(parsed)
    if (bought.success) {
      const owner = this.ledgerKey(player)
      const member = this.members.get(player.key)
      if (member && member.role !== 'owner') { this.send(player, { t: 'note', text: 'Only the company owner can buy plant units.' }); return true }
      const ledger = await this.ledger(owner)
      const eco = await this.economy()
      advance(ledger, now, eco)
      const error = buy(ledger, bought.data.u, bought.data.lvl, eco)
      if (error) { this.send(player, { t: 'note', text: error }); return true }
      this.markLedger(owner)
      const unit = UNITS.find(u => u.id === bought.data.u)
      await this.refreshPlant(owner, `${unit?.name ?? 'Unit'} installed.`)
      return true
    }
    const co = companyMessage.safeParse(parsed)
    if (co.success) { await this.onCompany(player, co.data); return true }
    const cc = companyChatMessage.safeParse(parsed)
    if (cc.success) {
      const member = this.members.get(player.key)
      const text = cleanChat(cc.data.text)
      if (!member || !text) return true
      player.chatTokens = Math.min(CHAT_BURST, player.chatTokens + (now - player.chatAt) / CHAT_REFILL_MS)
      player.chatAt = now
      if (player.chatTokens < 1) return true
      player.chatTokens -= 1
      for (const m of this.members.values()) {
        if (m.company !== member.company) continue
        const p = this.players.get(m.key)
        if (p) this.send(p, { t: 'cc', name: player.name, text, at: now })
      }
      return true
    }
    return false
  }

  private send(player: Player, message: unknown) {
    try { player.socket.send(JSON.stringify(message)) } catch { /* closing */ }
  }

  private broadcast(message: unknown, except?: string) {
    const text = JSON.stringify(message)
    for (const player of this.players.values()) {
      if (player.key === except) continue
      try { player.socket.send(text) } catch { /* closing */ }
    }
  }

  private scheduleFlush() {
    this.flushTimer ??= setTimeout(() => { this.flushTimer = null; void this.flush() }, FLUSH_MS)
  }

  private async flush() {
    const now = Date.now()
    const statements = []
    const bricks = [...this.dirtyBricks]
    const fixtures = [...this.dirtyFixtures]
    for (const idx of this.dirtyBricks) {
      const data = this.bricks.get(idx)
      if (data) statements.push(this.env.DB.prepare('INSERT INTO quarry_bricks (idx, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(idx) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').bind(idx, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), now))
    }
    this.dirtyBricks.clear()
    const imprints = [...this.dirtyImprints]
    for (const idx of this.dirtyImprints) {
      const data = this.imprints.get(idx)
      if (data) statements.push(this.env.DB.prepare('INSERT INTO quarry_imprints (idx, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(idx) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').bind(idx, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), now))
    }
    this.dirtyImprints.clear()
    for (const key of this.dirtyFixtures) {
      const line = this.fixtures.get(key)
      if (line) statements.push(this.env.DB.prepare('INSERT INTO quarry_fixtures (key, line, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET line = excluded.line, updated_at = excluded.updated_at').bind(key, line, now))
    }
    this.dirtyFixtures.clear()
    const machines = new Set<number>([...this.dirtyPoses, ...(this.dirtyOwners ? Array.from({ length: MACHINE_LIMIT }, (_, i) => i) : [])])
    for (const idx of machines) {
      const owner = this.owners.get(idx) ?? null
      const pose = this.poses.get(idx) ?? null
      if (!owner && !pose) {
        statements.push(this.env.DB.prepare('DELETE FROM quarry_machines WHERE idx = ?').bind(idx))
        continue
      }
      statements.push(this.env.DB.prepare('INSERT INTO quarry_machines (idx, owner, pose, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(idx) DO UPDATE SET owner = excluded.owner, pose = excluded.pose, updated_at = excluded.updated_at').bind(idx, owner, pose, now))
    }
    this.dirtyPoses.clear()
    this.dirtyOwners = false
    for (const key of this.dirtyAccounts) {
      const account = this.accounts.get(key)
      if (account) statements.push(this.env.DB.prepare('INSERT INTO quarry_accounts (key, name, last_seen) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET name = excluded.name, last_seen = excluded.last_seen').bind(key, account.name, this.players.has(key) ? now : account.lastSeen))
    }
    this.dirtyAccounts.clear()
    for (const owner of this.dirtyLedgers) {
      const ledger = this.ledgers.get(owner)
      if (!ledger) continue
      statements.push(this.env.DB.prepare('INSERT INTO quarry_ledgers (owner, state, updated_at) VALUES (?, ?, ?) ON CONFLICT(owner) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at').bind(owner, JSON.stringify(ledger), now))
      if (owner.startsWith('c:')) statements.push(this.env.DB.prepare('UPDATE quarry_companies SET earned = ? WHERE id = ?').bind(ledger.earned, Number(owner.slice(2))))
    }
    this.dirtyLedgers.clear()
    for (const key of this.dirtyMembers) {
      const member = this.members.get(key)
      if (member) statements.push(this.env.DB.prepare('UPDATE quarry_company_members SET contributed = ? WHERE key = ?').bind(member.contributed, key))
    }
    this.dirtyMembers.clear()
    let failed = false
    for (let start = 0; start < statements.length; start += 50) {
      try {
        await this.env.DB.batch(statements.slice(start, start + 50))
      } catch (error) {
        failed = true
        console.error('quarry flush failed', error instanceof Error ? error.message : 'unknown')
      }
    }
    if (failed) {
      for (const idx of bricks) this.dirtyBricks.add(idx)
      for (const idx of imprints) this.dirtyImprints.add(idx)
      for (const key of fixtures) this.dirtyFixtures.add(key)
      this.scheduleFlush()
    }
  }
}
