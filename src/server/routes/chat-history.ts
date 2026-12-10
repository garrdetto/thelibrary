import { z } from 'zod'
import type { Env } from '../env'
import { HttpError, json, readJson, requireSameOrigin } from '../http'
import { requireUser } from '../auth'
import { conversationItem, deleteConversation, findConversation, listConversations, renameConversation } from '../chat-conversations'

const conversationId = z.string().uuid()

const historyInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('rename'), id: conversationId, title: z.string().trim().min(1, 'Give the chat a name.').max(80) }),
  z.object({ action: z.literal('delete'), id: conversationId }),
])

/** `/api/chat-history`: the signed-in person's saved AI chat conversations. */
export async function chatHistory(request: Request, env: Env) {
  requireSameOrigin(request)
  const user = await requireUser(request, env, 'Sign in to see your saved chats.')
  if (!user.pages.includes('chat')) throw new HttpError(403, 'Access to AI chat is required.')

  if (request.method === 'GET') {
    const id = new URL(request.url).searchParams.get('id')
    if (!id) return json({ items: await listConversations(env, user.id) })
    const row = conversationId.safeParse(id).success ? await findConversation(env, user.id, id) : null
    if (!row) return json({ error: 'That chat is no longer saved.' }, 404)
    return json({ item: conversationItem(row) })
  }

  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  const input = historyInput.parse(await readJson(request, 4000))
  if (input.action === 'rename') {
    if (!await renameConversation(env, user.id, input.id, input.title)) return json({ error: 'That chat is no longer saved.' }, 404)
    return json({ ok: true, title: input.title })
  }
  if (!await deleteConversation(env, user.id, input.id)) return json({ error: 'That chat is no longer saved.' }, 404)
  return json({ ok: true })
}
