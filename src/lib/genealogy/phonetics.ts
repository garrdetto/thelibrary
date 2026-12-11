import { doubleMetaphone } from 'double-metaphone'

const umlauts: Record<string, [string, string]> = { 'ä': ['ae', 'a'], 'ö': ['oe', 'o'], 'ü': ['ue', 'u'], 'Ä': ['ae', 'a'], 'Ö': ['oe', 'o'], 'Ü': ['ue', 'u'] }

function stripMarks(text: string) {
  return text.normalize('NFKD').replace(/\p{M}+/gu, '').replace(/ß/g, 'ss').replace(/æ/gi, 'ae').replace(/ø/gi, 'o').replace(/œ/gi, 'oe').replace(/ł/gi, 'l').replace(/đ/gi, 'd')
}

/** NFKD fold: marks and punctuation stripped, lowercase, single spaces. Umlauts fold to the plain vowel here; see `foldVariants` for both renderings. */
export function foldName(text: string) {
  return stripMarks(text).toLowerCase().replace(/[^a-z ]+/g, ' ').replace(/\s+/g, ' ').trim()
}

/** Every folded rendering of a name: each umlaut gives both the "oe" and the "o" spelling (ß gives "ss"). */
export function foldVariants(text: string) {
  let variants = ['']
  for (const char of text.normalize('NFC')) {
    const pair = umlauts[char]
    variants = pair ? variants.flatMap(prefix => [prefix + pair[0], prefix + pair[1]]) : variants.map(prefix => prefix + char)
    if (variants.length > 16) variants = variants.slice(0, 16)
  }
  return [...new Set(variants.map(foldName).filter(Boolean))]
}

type DmRule = [pattern: string, start: string, beforeVowel: string, other: string]

const DM_RULES: DmRule[] = [
  ['schtsch', '2', '4', '4'], ['schtsh', '2', '4', '4'], ['schtch', '2', '4', '4'], ['shtch', '2', '4', '4'], ['shtsh', '2', '4', '4'], ['stsch', '2', '4', '4'], ['ttsch', '4', '4', '4'], ['zhdzh', '2', '4', '4'],
  ['shch', '2', '4', '4'], ['scht', '2', '43', '43'], ['schd', '2', '43', '43'], ['stch', '2', '4', '4'], ['strz', '2', '4', '4'], ['strs', '2', '4', '4'], ['stsh', '2', '4', '4'], ['szcz', '2', '4', '4'], ['szcs', '2', '4', '4'], ['ttch', '4', '4', '4'], ['ttsz', '4', '4', '4'], ['zdzh', '2', '4', '4'], ['tsch', '4', '4', '4'], ['zsch', '4', '4', '4'],
  ['chs', '5', '54', '54'], ['csz', '4', '4', '4'], ['czs', '4', '4', '4'], ['drz', '4', '4', '4'], ['drs', '4', '4', '4'], ['dsh', '4', '4', '4'], ['dsz', '4', '4', '4'], ['dzh', '4', '4', '4'], ['dzs', '4', '4', '4'], ['sch', '4', '4', '4'], ['sht', '2', '43', '43'], ['szt', '2', '43', '43'], ['shd', '2', '43', '43'], ['szd', '2', '43', '43'],
  ['tch', '4', '4', '4'], ['trz', '4', '4', '4'], ['trs', '4', '4', '4'], ['trch', '4', '4', '4'], ['tsh', '4', '4', '4'], ['tts', '4', '4', '4'], ['ttz', '4', '4', '4'], ['tzs', '4', '4', '4'], ['tsz', '4', '4', '4'], ['zdz', '2', '4', '4'], ['zhd', '2', '43', '43'], ['zsh', '4', '4', '4'],
  ['ai', '0', '1', ''], ['aj', '0', '1', ''], ['ay', '0', '1', ''], ['au', '0', '7', ''], ['ch', '5|4', '5|4', '5|4'], ['ck', '5|45', '5|45', '5|45'], ['cz', '4', '4', '4'], ['cs', '4', '4', '4'], ['ds', '4', '4', '4'], ['dz', '4', '4', '4'], ['dt', '3', '3', '3'],
  ['ei', '0', '1', ''], ['ej', '0', '1', ''], ['ey', '0', '1', ''], ['eu', '1', '1', ''], ['fb', '7', '7', '7'], ['ia', '1', '', ''], ['ie', '1', '', ''], ['io', '1', '', ''], ['iu', '1', '', ''], ['ks', '5', '54', '54'], ['kh', '5', '5', '5'], ['mn', '66', '66', '66'], ['nm', '66', '66', '66'],
  ['oi', '0', '1', ''], ['oj', '0', '1', ''], ['oy', '0', '1', ''], ['pf', '7', '7', '7'], ['ph', '7', '7', '7'], ['rz', '94|4', '94|4', '94|4'], ['rs', '94|4', '94|4', '94|4'], ['sh', '4', '4', '4'], ['sc', '2', '4', '4'], ['st', '2', '43', '43'], ['sd', '2', '43', '43'], ['sz', '4', '4', '4'],
  ['th', '3', '3', '3'], ['ts', '4', '4', '4'], ['tc', '4', '4', '4'], ['tz', '4', '4', '4'], ['ui', '0', '1', ''], ['uj', '0', '1', ''], ['uy', '0', '1', ''], ['ue', '0', '', ''], ['zd', '2', '43', '43'], ['zh', '4', '4', '4'], ['zs', '4', '4', '4'],
  ['a', '0', '', ''], ['b', '7', '7', '7'], ['c', '5|4', '5|4', '5|4'], ['d', '3', '3', '3'], ['e', '0', '', ''], ['f', '7', '7', '7'], ['g', '5', '5', '5'], ['h', '5', '5', ''], ['i', '0', '', ''], ['j', '1|4', '|4', '|4'], ['k', '5', '5', '5'], ['l', '8', '8', '8'], ['m', '6', '6', '6'], ['n', '6', '6', '6'],
  ['o', '0', '', ''], ['p', '7', '7', '7'], ['q', '5', '5', '5'], ['r', '9', '9', '9'], ['s', '4', '4', '4'], ['t', '3', '3', '3'], ['u', '0', '', ''], ['v', '7', '7', '7'], ['w', '7', '7', '7'], ['x', '5', '54', '54'], ['y', '1', '', ''], ['z', '4', '4', '4'],
]

const rulesByLetter = new Map<string, DmRule[]>()
for (const rule of DM_RULES) {
  const list = rulesByLetter.get(rule[0][0]) ?? []
  list.push(rule)
  rulesByLetter.set(rule[0][0], list)
}
for (const list of rulesByLetter.values()) list.sort((a, b) => b[0].length - a[0].length)

const DM_VOWELS = 'aeioujy'
const MAX_BRANCHES = 32

type Branch = { code: string; last: string }

/** Daitch–Mokotoff Soundex: every branch of the rule table, six digits each. */
export function daitchMokotoff(name: string) {
  const results = new Set<string>()
  for (const word of foldName(name).split(' ')) {
    const text = word.replace(/[^a-z]/g, '')
    if (!text) continue
    let branches: Branch[] = [{ code: '', last: '' }]
    let index = 0
    while (index < text.length) {
      const rule = (rulesByLetter.get(text[index]) ?? []).find(candidate => text.startsWith(candidate[0], index))
      if (!rule) { index++; continue }
      const next = text[index + rule[0].length]
      const choice = index === 0 ? rule[1] : next && DM_VOWELS.includes(next) ? rule[2] : rule[3]
      const options = choice.split('|')
      const force = rule[0] === 'mn' || rule[0] === 'nm'
      const grown: Branch[] = []
      for (const branch of branches) {
        for (const option of options) {
          const append = option !== '' && (force || branch.last !== option)
          grown.push({ code: append ? branch.code + option : branch.code, last: option })
        }
      }
      const seen = new Map<string, Branch>()
      for (const branch of grown) seen.set(`${branch.code}:${branch.last}`, branch)
      branches = [...seen.values()].slice(0, MAX_BRANCHES)
      index += rule[0].length
    }
    for (const branch of branches) results.add((branch.code + '000000').slice(0, 6))
  }
  return [...results]
}

/** Double Metaphone primary and alternate codes for every word of the name. */
export function metaphone(name: string) {
  const codes = new Set<string>()
  for (const word of foldName(name).split(' ')) {
    if (!word) continue
    for (const code of doubleMetaphone(word)) if (code) codes.add(code)
  }
  return [...codes]
}

/** Daitch–Mokotoff and Double Metaphone codes over every folded rendering of the name. */
export function nameCodes(name: string) {
  const dm = new Set<string>()
  const mp = new Set<string>()
  for (const variant of foldVariants(name)) {
    for (const code of daitchMokotoff(variant)) dm.add(code)
    for (const code of metaphone(variant)) mp.add(code)
  }
  return { dm: [...dm].sort(), mp: [...mp].sort() }
}

export function jaroWinkler(left: string, right: string) {
  const a = foldName(left)
  const b = foldName(right)
  if (!a.length && !b.length) return 1
  if (!a.length || !b.length) return 0
  if (a === b) return 1
  const window = Math.max(0, Math.floor(Math.max(a.length, b.length) / 2) - 1)
  const aMatched = new Array<boolean>(a.length).fill(false)
  const bMatched = new Array<boolean>(b.length).fill(false)
  let matches = 0
  for (let i = 0; i < a.length; i++) {
    const from = Math.max(0, i - window)
    const to = Math.min(b.length - 1, i + window)
    for (let j = from; j <= to; j++) {
      if (bMatched[j] || a[i] !== b[j]) continue
      aMatched[i] = true
      bMatched[j] = true
      matches++
      break
    }
  }
  if (!matches) return 0
  let transpositions = 0
  let k = 0
  for (let i = 0; i < a.length; i++) {
    if (!aMatched[i]) continue
    while (!bMatched[k]) k++
    if (a[i] !== b[k]) transpositions++
    k++
  }
  const jaro = (matches / a.length + matches / b.length + (matches - transpositions / 2) / matches) / 3
  let prefix = 0
  while (prefix < 4 && prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  return jaro + prefix * 0.1 * (1 - jaro)
}

export type CodedName = { dm: readonly string[]; mp: readonly string[] }

/** Two names are candidates when they share any Daitch–Mokotoff or Double Metaphone code. */
export function sharesCode(left: CodedName, right: CodedName) {
  const dm = new Set(left.dm)
  const mp = new Set(left.mp)
  return right.dm.some(code => dm.has(code)) || right.mp.some(code => mp.has(code))
}

export function isNameCandidate(left: string, right: string) {
  return sharesCode(nameCodes(left), nameCodes(right))
}

export type RankedName = { name: string; similarity: number }

/** Candidates for `target` among `names`, best Jaro–Winkler similarity on folded spellings first. */
export function rankCandidates(target: string, names: readonly string[]): RankedName[] {
  const coded = nameCodes(target)
  const targets = foldVariants(target)
  return names
    .filter(name => sharesCode(coded, nameCodes(name)))
    .map(name => ({ name, similarity: Math.max(...targets.flatMap(left => foldVariants(name).map(right => jaroWinkler(left, right))), 0) }))
    .sort((a, b) => b.similarity - a.similarity)
}

const NICKNAMES: Record<string, string[]> = {
  william: ['will', 'bill', 'billy', 'willie', 'wm'], robert: ['rob', 'bob', 'bobby', 'robt'], richard: ['rich', 'rick', 'dick'], james: ['jim', 'jimmy', 'jas'],
  john: ['jack', 'johnny', 'jno'], joseph: ['joe', 'jos'], charles: ['charlie', 'chas', 'chuck'], thomas: ['tom', 'tommy', 'thos'], henry: ['harry', 'hank', 'hy'],
  edward: ['ed', 'eddie', 'ned', 'edw'], george: ['geo'], frederick: ['fred', 'fritz'], margaret: ['maggie', 'peggy', 'meg', 'greta', 'gretchen'],
  elizabeth: ['eliza', 'liz', 'beth', 'betsy', 'betty', 'lisa', 'elsie', 'lizzie'], katherine: ['kate', 'katie', 'kathy', 'kitty', 'katharina', 'catherine'],
  mary: ['polly', 'molly', 'mae', 'maria', 'marie'], anna: ['ann', 'anne', 'annie', 'nancy'], johann: ['hans', 'johannes', 'john'], wilhelm: ['william', 'willi'],
  friedrich: ['fritz', 'frederick'], heinrich: ['henry', 'heinz'], benjamin: ['ben', 'benj'], samuel: ['sam'], daniel: ['dan'], michael: ['mike', 'mick'],
  patrick: ['pat', 'paddy'], theodore: ['ted', 'teddy', 'theo'], abraham: ['abe'], alexander: ['alex', 'sandy'], dorothy: ['dot', 'dolly'], sarah: ['sally', 'sadie'],
  susan: ['sue', 'susie'], helen: ['nellie', 'ellen'], francis: ['frank', 'fran'], frances: ['fanny', 'fran'], barbara: ['barb'], rebecca: ['becky'], christina: ['christine', 'tina'],
  matthias: ['matt', 'matthew'], jacob: ['jake', 'jakob'], lawrence: ['larry'], louis: ['lou', 'ludwig'], albert: ['al', 'bert'], august: ['gus'], gustav: ['gus'],
}

const nicknameIndex = new Map<string, Set<string>>()
for (const [formal, nicks] of Object.entries(NICKNAMES)) {
  const key = formal
  const group = new Set([key, ...nicks])
  for (const name of group) {
    const set = nicknameIndex.get(name) ?? new Set<string>()
    for (const other of group) set.add(other)
    nicknameIndex.set(name, set)
  }
}

/** True when one given name is a known nickname or short form of the other. */
export function isNickname(left: string, right: string) {
  const a = foldName(left)
  const b = foldName(right)
  if (!a || !b || a === b) return false
  return nicknameIndex.get(a)?.has(b) ?? false
}
