export type Style = {
  name: string
  starts: string[]
  levels: Record<string, string>[]
}

const normalize = (word: string) => word.toLowerCase().replaceAll('’', "'")
const protectedText = /((?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w.-]+\.[a-z]+|[@#][\p{L}\d_]+|\b[\w-]+(?:\.[\w-]+)+\b\S*)/giu

function matchCase(source: string, result: string) {
  if (source.length > 1 && source === source.toUpperCase()) return result.toUpperCase()
  if (/^[A-Z]/.test(source)) return result.charAt(0).toUpperCase() + result.slice(1)
  return result
}

function spelling(word: string, style: string, strength: number) {
  if (style === 'Chinese') {
    let value = word.replace(/^r/i, 'w')
    if (strength >= 2) value = value.replace(/r(?=[aeiou])/gi, 'w')
    if (strength >= 3) value = value.replace(/r/gi, 'w')
    if (strength >= 4) value = value.replace(/l/gi, 'w').replace(/^th(?=[aeiou])/i, 'd').replace(/th$/i, 'f').replace(/ing$/i, 'in')
    return value
  }
  if (strength === 4 && style === 'Ghetto') {
    return word.replace(/^([a-z]{3,})ing$/i, '$1in')
  }
  if (strength >= 3 && ['Ghetto', 'Pirate', 'Southern'].includes(style)) {
    return word.replace(/^([a-z]{3,})ing$/i, '$1in’')
  }
  return word
}

export function translator(style: Style, strength: number) {
  const phrases = new Map<string, string>()
  for (const level of style.levels.slice(0, strength)) {
    for (const [key, value] of Object.entries(level)) {
      const phrase = normalize(key)
      phrases.set(phrase, value)
      if (strength >= 3 && /(?:n't|'m|'re|'ll|'ve)\b/.test(phrase)) phrases.set(phrase.replaceAll("'", ''), value)
    }
  }
  const longest = Math.max(1, ...Array.from(phrases.keys(), key => key.split(' ').length))
  function rewrite(text: string) {
    const parts = text.split(/([\p{L}\p{N}_]+(?:['’][\p{L}\p{N}_]+)*)/u)
    for (let i = 1; i < parts.length; i += 2) {
      let key = normalize(parts[i])
      let end = i
      let result = phrases.get(key)
      for (let j = i + 2; j < parts.length && j < i + longest * 2 && /^[ \t]+$/.test(parts[j - 1]); j += 2) {
        key += ' ' + normalize(parts[j])
        if (phrases.has(key)) {
          result = phrases.get(key)
          end = j
        }
      }
      const source = parts.slice(i, end + 1).join('')
      parts[i] = matchCase(source, result ?? spelling(source, style.name, strength))
      while (i < end) {
        parts[++i] = ''
        parts[++i] = ''
      }
    }
    return parts.join('')
  }

  return (message: string) => {
    if (!strength || !message.trim()) return message
    const parts = message.split(protectedText)
    const output = parts.map((part, index) => index % 2 ? part : rewrite(part)).join('')
    const start = style.starts[strength - 1]
    if (start && /[a-z]/i.test(parts[0]) && output === message
      && !/^\s*(hey+|hello|hi|yo|ayo|howdy|ahoy|uh|well|my friend)\b/i.test(message)) {
      return output.replace(/^(\s*)/, `$1${start}, `)
    }
    return output
  }
}

export function prepareRewrite(text: string) {
  const saved: string[] = []
  const masked = text.replace(new RegExp(protectedText.source + String.raw`|\+?\d[\d ().:/-]*\d|\d|\r?\n`, 'giu'), value => {
    saved.push(value)
    return `[[${saved.length}]]`
  })
  function restore(reply: string) {
    const tokens = reply.match(/\[\[\d+\]\]/g) ?? []
    if (tokens.length !== saved.length || tokens.some((id, i) => id !== `[[${i + 1}]]`)) return null
    return reply.replace(/\[\[(\d+)\]\]/g, (_, id) => saved[Number(id) - 1])
  }
  return { masked, restore }
}
