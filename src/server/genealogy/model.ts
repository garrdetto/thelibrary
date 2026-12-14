import type { Env } from '../env.js'
import { ThinkingLevel } from '@google/genai'
import { gemini, TEXT_MODEL } from '../gemini.js'

/** A JSON-returning language model: the system text, the user text and a JSON schema in; parsed JSON (or null) out. */
export type JsonModel = (system: string, prompt: string, schema: Record<string, unknown>) => Promise<unknown>

/**
 * Gemini `gemini-3-flash-preview` through `src/server/gemini.ts`. Provider errors are never passed on: a failed call
 * throws a plain error the job runner records as "model unavailable" and retries with backoff.
 */
export function geminiJson(env: Env): JsonModel {
  return async (system, prompt, schema) => {
    try {
      const result = await gemini(env, 150_000).models.generateContent({
        model: TEXT_MODEL,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 16000, temperature: 0, thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } },
      })
      const text = (result.candidates?.[0]?.content?.parts ?? []).filter(part => part.text && !part.thought).map(part => part.text).join('').trim()
      return text ? JSON.parse(text) : null
    } catch (error) {
      logProviderError('gemini', error)
      throw new Error('model unavailable')
    }
  }
}

/** Logs a provider failure for the Worker's logs only (status and a short message); it never reaches a page. */
export function logProviderError(provider: string, error: unknown) {
  const status = (error as { status?: number })?.status ?? ''
  const message = error instanceof Error ? error.message : String(error)
  console.error(`genealogy ${provider} failed`, status, message.slice(0, 300))
}

/** OpenAI (OPENAI_API_KEY) as a JSON model through the Responses API, for when Gemini is not set up or fails. */
export function openAIJson(env: Pick<Env, 'OPENAI_API_KEY' | 'OPENAI_TEXT_MODEL'>): JsonModel | null {
  const key = env.OPENAI_API_KEY?.trim()
  if (!key) return null
  return async (system, prompt, schema) => {
    let response: Response
    try {
      response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify({ model: env.OPENAI_TEXT_MODEL?.trim() || 'gpt-5-mini', instructions: system, input: prompt, text: { format: { type: 'json_schema', name: 'answer', schema, strict: false } }, max_output_tokens: 16000 }),
        signal: AbortSignal.timeout(150_000),
      })
    } catch (error) { logProviderError('openai', error); throw new Error('model unavailable') }
    if (!response.ok) { logProviderError('openai', new Error(`HTTP ${response.status}: ${(await response.text().catch(() => '')).slice(0, 200)}`)); throw new Error('model unavailable') }
    const answer = await response.json() as { output?: { type?: string; content?: { type?: string; text?: string }[] }[] }
    const text = (answer.output ?? []).filter(item => item.type === 'message').flatMap(item => item.content ?? []).filter(part => part.type === 'output_text').map(part => part.text ?? '').join('').trim()
    const start = text.indexOf('{')
    const end = text.lastIndexOf('}')
    if (start < 0 || end <= start) return null
    try { return JSON.parse(text.slice(start, end + 1)) } catch { return null }
  }
}

/** The first model, and the second when the first fails. */
export function withFallback(first: JsonModel | null, second: JsonModel | null): JsonModel | null {
  if (!first || !second) return first ?? second
  return async (system, prompt, schema) => {
    try { return await first(system, prompt, schema) } catch { return second(system, prompt, schema) }
  }
}
