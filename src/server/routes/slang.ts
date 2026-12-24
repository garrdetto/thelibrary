import { requireUser } from '../auth.js'
import type { Env } from '../env.js'
import { HttpError, json } from '../http.js'
import { styles } from '../slang.js'

export async function slang(request: Request, env: Env) {
  if (request.method !== 'GET') throw new HttpError(405, 'Method not allowed.')
  const user = await requireUser(request, env, 'Sign in to use the translator.')
  if (!user.isAdmin) throw new HttpError(403, 'Administrator access required.')
  return json(styles)
}
