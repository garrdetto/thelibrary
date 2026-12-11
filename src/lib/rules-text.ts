export function cleanRulesText(text: string) {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

export function ruleLines(rules: string) {
  return cleanRulesText(rules).split('\n').map(line => line.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim()).filter(Boolean)
}

export const ruleKey = (text: string) => text.toLowerCase().replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim()

export function appendRules(current: string, additions: string[]) {
  const keys = new Set(ruleLines(current).map(ruleKey))
  const fresh: string[] = []
  for (const rule of additions.map(item => item.replace(/\s+/g, ' ').trim())) {
    const key = ruleKey(rule)
    if (!key || keys.has(key)) continue
    keys.add(key)
    fresh.push(`- ${rule}`)
  }
  return cleanRulesText([cleanRulesText(current), ...fresh].filter(Boolean).join('\n'))
}
