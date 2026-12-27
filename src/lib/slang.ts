export type Voice = {
  plans: string[]
  ride: string[]
  invite: string[]
  request: string[]
  rejection: string[]
  callback: string[]
  want: string[]
  address: string[]
}

export type Style = {
  name: string
  starts: string[]
  bank?: PhraseBank
  voice?: Voice
  variations?: Record<string, string[]>
  levels: Record<string, string>[]
}

const normalize = (word: string) => word.toLowerCase().replaceAll('’', "'")
const protectedText = /((?:https?:\/\/|www\.)\S+|[\w.+-]+@[\w.-]+\.[a-z]+|[@#][\p{L}\d_]+|\b[\w-]+(?:\.[\w-]+)+\b\S*)/giu

function matchCase(source: string, result: string) {
  if (source.length > 1 && source === source.toUpperCase()) return result.toUpperCase()
  if (/^[A-Z]/.test(source)) return result.charAt(0).toUpperCase() + result.slice(1)
  return result
}

type Entry = [string[], string[]]
export type PhraseBank = { actions: Entry[], frames: Entry[], replies: Entry[] }

const keyFor = (line: string) => normalize(line).replaceAll("'", '').replace(/\bu\b/g, 'you').replace(/\br\b/g, 'are').replace(/\s+/g, ' ').trim()
function compile(bank: PhraseBank) {
  const index = (rows: Entry[]) => new Map(rows.flatMap(([keys, values]) => keys.map(key => [keyFor(key), values] as const)))
  const frames = index(bank.frames)
  return { frames, actions: index(bank.actions), replies: index(bank.replies), starts: Array.from(frames.keys()).sort((a,b) => b.length - a.length) }
}
const indexes = new WeakMap<PhraseBank, ReturnType<typeof compile>>()

export function lookup(bank: PhraseBank, line: string, turn: number, strength: number) {
  let table = indexes.get(bank)
  if (!table) {
    table = compile(bank)
    indexes.set(bank, table)
  }
  const pick = (items: string[]) => items[(strength - 1 + turn) % items.length]
  const time = line.match(/\s+(?:(?:later )?(?:tonight|today|tomorrow|this weekend|this evening|this afternoon|tomorrow morning|tomorrow night)|later|after work|right now|on (?:mon|tues|wednes|thurs|fri|satur|sun)day)(?: at \[\[\d+\]\])?$|\s+at \[\[\d+\]\]$/i)?.[0] ?? ''
  const key = keyFor(line.slice(0, line.length - time.length))
  const reply = table.replies.get(key)
  if (reply) return pick(reply) + time
  const start = table.starts.find(prefix => key.startsWith(prefix + ' '))
  if (!start) return
  const action = table.actions.get(key.slice(start.length + 1))
  if (!action) return
  return pick(table.frames.get(start)!).replace('$', () => action[0] + time)
}

export function libraryLine(bank: PhraseBank, line: string, turn: number, strength: number) {
  const greeting = line.match(/^(?:hey|hi|hello|yo)(?: +(?:man|bro|friend))?[, ]+/i)?.[0] ?? ''
  const body = line.slice(greeting.length)
  if (/\b(?:and|but)\b/i.test(body)) {
    const whole = lookup(bank, body.replace(/, (?=but |and )/gi, ' '), turn, strength)
    if (whole) return matchCase(line, greeting + whole)
  }
  const clauses = body.split(/(,?\s+(?:and|but|so|because|then)\s+|,\s+)/i)
  const parts: string[] = []
  for (let i = 0; i < clauses.length; i += 2) {
    const result = lookup(bank, clauses[i], turn + i / 2, strength)
    if (!result) return
    parts.push(result, clauses[i + 1] ?? '')
  }
  return matchCase(line, greeting + parts.join(''))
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

function dictionaries(style: Style, mixed: boolean) {
  const phrases = new Map<string, string>()
  for (const level of style.levels) {
    for (const [key, value] of Object.entries(level)) {
      const phrase = normalize(key)
      phrases.set(phrase, value)
      if (/(?:n't|'m|'re|'ll|'ve)\b/.test(phrase)) phrases.set(phrase.replaceAll("'", ''), value)
    }
  }
  const varied = new Map<string, string[]>()
  if (mixed) {
    for (const [key, choices] of Object.entries(style.variations ?? {})) {
      const phrase = normalize(key)
      for (const entry of [phrase, phrase.replaceAll("'", '')]) {
        varied.set(entry, choices)
        phrases.set(entry, choices[0])
      }
    }
  }
  const longest = Math.max(1, ...Array.from(phrases.keys(), key => key.split(' ').length))
  return { phrases, varied, longest }
}

const plain = new WeakMap<Style, ReturnType<typeof dictionaries>>()
const mixed = new WeakMap<Style, ReturnType<typeof dictionaries>>()

export function translator(style: Style, strength: number, variant = 0) {
  const cache = strength > 1 || variant ? mixed : plain
  if (!cache.has(style)) cache.set(style, dictionaries(style, cache === mixed))
  const { phrases, varied, longest } = cache.get(style)!
  let cursor = variant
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
      const options = varied.get(normalize(source).replace(/[ \t]+/g, ' '))
      if (options) result = options[cursor++ % options.length]
      parts[i] = matchCase(source, result ?? spelling(source, style.name, 4))
      while (i < end) {
        parts[++i] = ''
        parts[++i] = ''
      }
    }
    return parts.join('')
  }

  function sentence(line: string, turn: number) {
    const exact = style.bank && libraryLine(style.bank, line, turn, strength)
    if (exact) return exact
    const voice = style.voice
    if (!voice || strength === 1 && !variant || !/[a-z]/i.test(line)) return rewrite(line)
    const pick = (choices: string[]) => {
      const size = choices.length / 4
      const index = (strength - 1) * size + turn % size - Math.floor(turn / size) * size + choices.length * 4
      return choices[index % choices.length]
    }
    const input = line.replace(/^(?:hey|hi|hello|yo)(?: +(?:man|bro|friend))?[, ]+/i, '').replace(/[’]/g, "'").replace(/[ \t]+/g, ' ')
    const greeting = line.match(/^(?:hey|hi|hello|yo)(?: +(?:man|bro|friend))?[, ]+/i)?.[0]
    const plan = /^(?:what are you doing|what are you up to|what do you have planned|what are your plans|wyd)(?: (tonight|today|tomorrow|later|right now|this weekend|this evening|after .+|on .+|at .+))?$/i.exec(input)
    const ride = /^(?:do you want me to|should i|would you like me to|want me to|do you need me to) (?:come )?(?:pick you up|get you|give you a ride)(?: (.+))?$/i.exec(input)
    const patterns: [keyof Voice, RegExp][] = [
      ['rejection', /^i (?:do not|don'?t) (?:want to|wanna) (.+)$/i],
      ['callback', /^(?:please )?(?:text me|message me|let me know) (?:when|once|as soon as) (.+)$/i],
      ['invite', /^(?:do you want to|do you wanna|would you like to|wanna|do you feel like we should|should we|want to) (.+)$/i],
      ['request', /^(?:could you|can you|would you|will you) (?:please )?(.+)$/i],
      ['want', /^i (?:want to|wanna|would like to) (.+)$/i],
    ]
    let result = ''
    if (plan || ride) {
      const when = (plan || ride)?.[1]
      const phrase = pick(plan ? voice.plans : voice.ride)
      result = !when ? phrase : turn % 2 || / or (?:what|nah)$/.test(phrase) ? rewrite(when) + ', ' + phrase : phrase + ' ' + rewrite(when)
    } else {
      for (const [kind, pattern] of patterns) {
        const match = pattern.exec(input)
        if (!match) continue
        result = pick(voice[kind]).replace('$', () => rewrite(match[1]))
        break
      }
    }
    if (!result && strength >= 2 && turn % 2 === 0) {
      const conditional = /^(if|when|once|after|before) ([^,]+), (.+)$/i.exec(input)
      if (conditional && !/\[\[/.test(input)) {
        result = rewrite(conditional[3]) + ' ' + conditional[1].toLowerCase() + ' ' + rewrite(conditional[2])
      }
    }
    const address = pick(voice.address)
    if (!result) {
      const changed = cursor
      const base = rewrite(line)
      if (cursor !== changed && (!turn || strength < 4)) return base
      if (style.name === 'Chinese' && /^eggrolls?$/i.test(line)) return rewrite(line)
      if (!turn && strength <= 2) return base
      const body = greeting ? rewrite(input) : base
      if (!body || !/\s/.test(body) && !turn) return base
      return matchCase(line, turn % 2 ? address + ', ' + body : body + ', ' + address)
    }
    if (greeting) result = rewrite(greeting.trim().replace(/,$/, '')) + ', ' + result
    if (turn >= 4 && turn % 3 === 1 && !greeting) result = turn % 2 ? address + ', ' + result : result + ', ' + address
    return matchCase(line, result)
  }

  return (message: string) => {
    if (!strength || !message.trim()) return message
    cursor = variant
    let index = 0
    return message.split(/(\r?\n)/).map(lineText => {
      if (!lineText.trim()) return lineText
      const { masked, restore } = prepareRewrite(lineText)
      const output = masked.replace(/[^.!?\r\n]+/g, chunk => {
        const line = chunk.trim()
        if (!line || !/[a-z]/i.test(line)) return chunk
        return chunk.replace(line, () => sentence(line, variant + index++))
      })
      return restore(output) ?? lineText.split(protectedText).map((part, i) => i % 2 ? part : rewrite(part)).join('')
    }).join('')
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
