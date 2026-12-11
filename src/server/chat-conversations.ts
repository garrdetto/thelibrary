import type { Env } from './env'
import { HttpError, parseStored } from './http'
import type { ChatConversationSummary, Creation, Message } from '../lib/studio-types'

export type ChatConversationRow = { id: string; user_id: string; title: string; messages: string; created_at: number; updated_at: number }

export const CHAT_CONVERSATION_LIMIT = 500
const STORED_MESSAGES_MAX = 1_500_000

let tableReady: Promise<unknown> | null = null

/** Migration 0061, also created on first use. */
export function ensureChatConversations(env: Env) {
  tableReady ??= env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS chat_conversations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      messages TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS chat_conversations_user_idx ON chat_conversations (user_id, updated_at)'),
  ]).catch(error => {
    tableReady = null
    throw error
  })
  return tableReady
}

const LEGACY_PREFIX = "substr(other.messages, 1, length(chat.messages) - 1) = substr(chat.messages, 1, length(chat.messages) - 1)"

/**
 * Chats from before saved conversations kept one `creations` row per reply, each holding the whole conversation so far.
 * The newest row of each conversation (one no longer row continues) becomes its saved conversation, under that row's id.
 */
export async function importLegacyChats(env: Env, userId: string) {
  await env.DB.prepare(`INSERT OR IGNORE INTO chat_conversations (id, user_id, title, messages, created_at, updated_at)
    SELECT chat.id, chat.user_id, chat.title, chat.messages,
      (SELECT MIN(first.created_at) FROM creations first WHERE first.user_id = chat.user_id AND first.kind = 'chat' AND substr(chat.messages, 1, length(first.messages) - 1) = substr(first.messages, 1, length(first.messages) - 1)),
      chat.created_at
    FROM creations chat
    WHERE chat.user_id = ? AND chat.kind = 'chat' AND json_valid(chat.messages) AND json_array_length(chat.messages) > 0
      AND NOT EXISTS (SELECT 1 FROM creations other WHERE other.user_id = chat.user_id AND other.kind = 'chat' AND other.id <> chat.id AND length(other.messages) > length(chat.messages) AND ${LEGACY_PREFIX})`).bind(userId).run()
}

export async function listConversations(env: Env, userId: string) {
  await ensureChatConversations(env)
  const query = () => env.DB.prepare(`SELECT id, title, created_at, updated_at, CASE WHEN json_valid(messages) THEN json_array_length(messages) ELSE 0 END AS turns
    FROM chat_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?`).bind(userId, CHAT_CONVERSATION_LIMIT).all<{ id: string; title: string; created_at: number; updated_at: number; turns: number }>()
  let { results } = await query()
  if (!results.length) {
    const legacy = await env.DB.prepare("SELECT 1 AS found FROM creations WHERE user_id = ? AND kind = 'chat' LIMIT 1").bind(userId).first()
    if (legacy) {
      await importLegacyChats(env, userId)
      results = (await query()).results
    }
  }
  return results.map((row): ChatConversationSummary => ({ id: row.id, title: row.title, messageCount: row.turns, createdAt: new Date(row.created_at).toISOString(), updatedAt: new Date(row.updated_at).toISOString() }))
}

export async function findConversation(env: Env, userId: string, id: string) {
  await ensureChatConversations(env)
  return env.DB.prepare('SELECT * FROM chat_conversations WHERE id = ? AND user_id = ?').bind(id, userId).first<ChatConversationRow>()
}

export function conversationItem(row: ChatConversationRow): Creation {
  const messages = parseStored<Message[]>(row.messages, [])
  const lastUser = [...messages].reverse().find(message => message.role === 'user')
  const lastReply = [...messages].reverse().find(message => message.role === 'assistant')
  return {
    id: row.id, kind: 'chat', title: row.title, prompt: lastUser?.content ?? '', content: lastReply?.content ?? '', messages,
    settings: null, imageMime: null, parentId: null, tuning: [], stylePrompt: null, createdAt: new Date(row.created_at).toISOString(),
  }
}

/** Saves the whole conversation after each reply: a new conversation gets a row, a continued one is updated in place. */
export async function saveConversation(env: Env, userId: string, existing: ChatConversationRow | null, title: string, messages: Message[]) {
  const stored = JSON.stringify(messages)
  if (stored.length > STORED_MESSAGES_MAX) throw new HttpError(413, 'This conversation is full. Start a new chat to keep going.')
  const now = Date.now()
  if (existing) {
    await env.DB.prepare('UPDATE chat_conversations SET messages = ?, updated_at = ? WHERE id = ? AND user_id = ?').bind(stored, now, existing.id, userId).run()
    return { ...existing, messages: stored, updated_at: now }
  }
  const row: ChatConversationRow = { id: crypto.randomUUID(), user_id: userId, title: title.trim().slice(0, 80) || 'New chat', messages: stored, created_at: now, updated_at: now }
  await env.DB.prepare('INSERT INTO chat_conversations (id, user_id, title, messages, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(row.id, row.user_id, row.title, row.messages, row.created_at, row.updated_at).run()
  await env.DB.prepare('DELETE FROM chat_conversations WHERE user_id = ? AND id NOT IN (SELECT id FROM chat_conversations WHERE user_id = ? ORDER BY updated_at DESC LIMIT ?)')
    .bind(userId, userId, CHAT_CONVERSATION_LIMIT).run()
  return row
}

export async function renameConversation(env: Env, userId: string, id: string, title: string) {
  await ensureChatConversations(env)
  const result = await env.DB.prepare('UPDATE chat_conversations SET title = ? WHERE id = ? AND user_id = ?').bind(title, id, userId).run()
  return result.meta.changes > 0
}

/** Also removes the conversation's older per-reply rows, so a deleted chat can't be imported again. */
export async function deleteConversation(env: Env, userId: string, id: string) {
  const row = await findConversation(env, userId, id)
  if (!row) return false
  await env.DB.batch([
    env.DB.prepare("DELETE FROM creations WHERE user_id = ? AND kind = 'chat' AND length(messages) <= length(?) AND substr(?, 1, length(messages) - 1) = substr(messages, 1, length(messages) - 1)").bind(userId, row.messages, row.messages),
    env.DB.prepare('DELETE FROM chat_conversations WHERE id = ? AND user_id = ?').bind(id, userId),
  ])
  return true
}
