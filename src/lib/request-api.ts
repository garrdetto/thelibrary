export async function requestApi(url: string, body?: unknown, method = body ? 'POST' : 'GET') {
  const response = await fetch(url, body ? { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : { method })
  const result = await response.json().catch(() => ({ error: response.status === 429 ? 'Please slow down and try again in a moment.' : 'The cloud service could not be reached. Please try again shortly.' }))
  if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.')
  return result
}
