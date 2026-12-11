import type { Env } from '../env.js'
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
      const result = await gemini(env).models.generateContent({
        model: TEXT_MODEL,
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        config: { systemInstruction: system, responseMimeType: 'application/json', responseJsonSchema: schema, maxOutputTokens: 4000, temperature: 0 },
      })
      const text = (result.candidates?.[0]?.content?.parts ?? []).filter(part => part.text && !part.thought).map(part => part.text).join('').trim()
      return text ? JSON.parse(text) : null
    } catch {
      throw new Error('model unavailable')
    }
  }
}
