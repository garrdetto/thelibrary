import { answerJsonSchema, excelSystemPrompt, excelUserPrompt, readAnswer, type ExcelAnswer, type ExcelAsk } from './ai'

export const DEFAULT_OLLAMA = 'http://localhost:11434'

function reachHelp(origin: string) {
  return `Your local AI didn’t answer. Check that Ollama is running on this computer, that it allows this site (set the environment variable OLLAMA_ORIGINS=${origin} and restart Ollama), and that the browser is allowed to reach local apps if it asks.`
}

export async function listLocalModels(endpoint: string, origin: string): Promise<string[]> {
  let response: Response
  try { response = await fetch(`${endpoint.replace(/\/+$/, '')}/api/tags`) } catch { throw new Error(reachHelp(origin)) }
  if (!response.ok) throw new Error(reachHelp(origin))
  const data = await response.json().catch(() => ({})) as { models?: { name?: string }[] }
  return (data.models ?? []).map(model => model.name ?? '').filter(Boolean)
}

/** Asks a model running in Ollama on this computer. The request goes straight from this page to localhost; nothing passes through the site. */
export async function askLocal(endpoint: string, model: string, ask: Pick<ExcelAsk, 'task' | 'instruction' | 'focus' | 'outline'>, origin: string, signal?: AbortSignal): Promise<ExcelAnswer> {
  let response: Response
  try {
    response = await fetch(`${endpoint.replace(/\/+$/, '')}/api/chat`, {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, stream: false, format: answerJsonSchema, options: { temperature: 0.2, num_ctx: 32_768 }, messages: [{ role: 'system', content: excelSystemPrompt() }, { role: 'user', content: excelUserPrompt(ask) }] }),
    })
  } catch (failure) {
    if (failure instanceof DOMException && failure.name === 'AbortError') throw failure
    throw new Error(reachHelp(origin))
  }
  if (response.status === 404) throw new Error(`The model “${model}” isn’t installed in Ollama. Run: ollama pull ${model}`)
  if (!response.ok) throw new Error(reachHelp(origin))
  const data = await response.json().catch(() => null) as { message?: { content?: string } } | null
  const text = data?.message?.content ?? ''
  let parsed: unknown = null
  try { parsed = JSON.parse(text) } catch { const match = /\{[\s\S]*\}/.exec(text); if (match) try { parsed = JSON.parse(match[0]) } catch {} }
  const answer = readAnswer(parsed)
  if (!answer) throw new Error('The local model’s answer could not be read. Try again or pick a larger model.')
  return answer
}
