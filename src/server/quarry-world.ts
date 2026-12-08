import { z } from 'zod'
import type { Env } from './env.js'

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

export const identitySchema = z.object({ key: z.string().regex(/^(member:[A-Za-z0-9-]{1,64}|guest:[A-Za-z0-9]{12,64})$/), name: z.string().min(1).max(40), member: z.boolean() })
const stateMessage = z.object({ t: z.literal('s'), d: z.string().max(STATE_LIMIT) })
const brickMessage = z.object({ t: z.literal('b'), d: z.string().max(BRICK_TEXT_LIMIT).regex(/^[A-Za-z0-9+/]*={0,2}$/) })
const chatMessage = z.object({ t: z.literal('c'), text: z.string().max(400) })
const CHAT_LIMIT = 200
const CHAT_HISTORY = 40
const CHAT_BURST = 5
const CHAT_REFILL_MS = 2000
const lineNumber = /^-?\d+(\.\d+)?(e[-+]?\d+)?$/i

type Player = QuarryIdentity & { socket: ServerSocket; joined: number; tokens: number; refilled: number; chatTokens: number; chatAt: number }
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

export function restoreLine(line: string) {
  const f = line.trim().split(/\s+/)
  if (f.length !== 28 || f[0] !== 'M') return null
  return ['T', ...f.slice(1, 15), f[22], f[23], f[24]].join(' ')
}

/**
 * One shared quarry for everyone. Clients simulate the world themselves; this object relays their state lines,
 * decides the host (the client that runs the crew and unclaimed machines), owns the list of who has which machine,
 * and keeps the dug and built terrain as 8x8x8-voxel bricks so the pit stays as players left it.
 * Saved state lives in D1 (`quarry_bricks`, `quarry_machines`, `quarry_accounts`); memory only caches it.
 */
export class QuarryWorld {
  private readonly players = new Map<string, Player>()
  private readonly accounts = new Map<string, Account>()
  private readonly owners = new Map<number, string>()
  private readonly poses = new Map<number, string>()
  private readonly bricks = new Map<number, Uint8Array>()
  private readonly chat: ChatLine[] = []
  private readonly dirtyBricks = new Set<number>()
  private readonly dirtyPoses = new Set<number>()
  private readonly dirtyAccounts = new Set<string>()
  private dirtyOwners = false
  private host = ''
  private flushTimer: ReturnType<typeof setTimeout> | null = null
  private loaded: Promise<void>

  constructor(state: DurableState, private readonly env: Env) {
    this.loaded = state.blockConcurrencyWhile(() => this.load())
  }

  private async tables() {
    await this.env.DB.batch([
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_bricks (idx INTEGER PRIMARY KEY, data BLOB NOT NULL, updated_at INTEGER NOT NULL)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_machines (idx INTEGER PRIMARY KEY, owner TEXT, pose TEXT, updated_at INTEGER NOT NULL)'),
      this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_accounts (key TEXT PRIMARY KEY, name TEXT NOT NULL, last_seen INTEGER NOT NULL)'),
    ])
  }

  private async load() {
    await this.tables()
    await this.resetOnNewGeneration()
    const accounts = await this.env.DB.prepare('SELECT key, name, last_seen FROM quarry_accounts').all<{ key: string; name: string; last_seen: number }>()
    for (const row of accounts.results) this.accounts.set(row.key, { key: row.key, name: row.name, lastSeen: row.last_seen })
    const machines = await this.env.DB.prepare('SELECT idx, owner, pose FROM quarry_machines').all<{ idx: number; owner: string | null; pose: string | null }>()
    for (const row of machines.results) {
      if (row.owner) this.owners.set(row.idx, row.owner)
      if (row.pose) this.poses.set(row.idx, row.pose)
    }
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
  }

  /** A new world layout (WORLD_GENERATION) makes the saved bricks and machine poses meaningless, so they are cleared once. */
  private async resetOnNewGeneration() {
    await this.env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)').run()
    const row = await this.env.DB.prepare("SELECT value FROM quarry_settings WHERE key = 'world-generation'").first<{ value: string }>()
    if (row?.value === String(WORLD_GENERATION)) return this.resetOnNewMachineLayout()
    await this.env.DB.batch([
      this.env.DB.prepare('DELETE FROM quarry_bricks'),
      this.env.DB.prepare('DELETE FROM quarry_machines'),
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
      return Response.json({ online: this.players.size, bricks: this.bricks.size }, { headers: { 'cache-control': 'no-store' } })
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
    const player: Player = { ...identity, socket, joined: now, tokens: BRICKS_PER_SECOND, refilled: now, chatTokens: CHAT_BURST, chatAt: now }
    this.players.set(identity.key, player)
    this.accounts.set(identity.key, { key: identity.key, name: identity.name, lastSeen: now })
    this.dirtyAccounts.add(identity.key)
    if (!this.host || !this.players.has(this.host)) this.host = identity.key

    const restore = [...this.poses.values()]
      .map(line => restoreLine(line))
      .filter((line): line is string => line !== null)
      .join('\n')
    this.send(player, { t: 'hello', you: identity.key, host: this.host, accounts: this.accountList(), owners: this.ownerMap(), restore, chat: this.chat })
    void this.sendBricks(player)
    this.broadcast({ t: 'roster', host: this.host, accounts: this.accountList() }, identity.key)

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
      return { key, name: account?.name ?? 'Worker', online, offline: online ? 0 : Math.round((now - (account?.lastSeen ?? now)) / 1000) }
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
    const chat = chatMessage.safeParse(parsed)
    if (chat.success) {
      this.onChat(player, chat.data.text)
      return
    }
    const state = stateMessage.safeParse(parsed)
    if (!state.success) return
    const message = state.data
    const relay: string[] = []
    for (const raw of message.d.split('\n')) {
      const line = raw.trim()
      if (!line) continue
      const fields = line.split(' ')
      if (!['P', 'L', 'M', 'N', 'E'].includes(fields[0]) || fields.length > 30) continue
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
    if (count > player.tokens) return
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
    for (const idx of this.dirtyBricks) {
      const data = this.bricks.get(idx)
      if (data) statements.push(this.env.DB.prepare('INSERT INTO quarry_bricks (idx, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(idx) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at').bind(idx, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength), now))
    }
    this.dirtyBricks.clear()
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
    for (let start = 0; start < statements.length; start += 50) {
      try {
        await this.env.DB.batch(statements.slice(start, start + 50))
      } catch (error) {
        console.error('quarry flush failed', error instanceof Error ? error.message : 'unknown')
      }
    }
  }
}
