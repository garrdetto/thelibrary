export const REDACTED = '[removed]'

const anyCase = (word: string) => [word, word[0].toUpperCase() + word.slice(1), word.toUpperCase()]
const SUFFIXES = ['street', 'st', 'avenue', 'ave', 'av', 'road', 'rd', 'lane', 'ln', 'drive', 'dr', 'boulevard', 'blvd', 'ct', 'way', 'pl', 'terrace', 'ter', 'circle', 'cir', 'parkway', 'pkwy', 'highway', 'hwy', 'trail', 'trl', 'plaza', 'plz', 'alley', 'aly', 'crescent', 'cres', 'pike', 'turnpike', 'tpke', 'expressway', 'expy', 'freeway', 'fwy', 'loop']
const STREET_SUFFIX = [...new Set(SUFFIXES.flatMap(anyCase))].join('|')
const DIRECTION = String.raw`(?:${['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw', 'north', 'south', 'east', 'west'].flatMap(anyCase).join('|')})\.?`
const NAME_WORD = String.raw`(?:[\p{Lu}][\p{L}'.\-]*|\d+(?:st|nd|rd|th|ST|ND|RD|TH))`
const LOWER_WORD = String.raw`[\p{Ll}][\p{L}'\-]*`
const HOUSE = String.raw`(?:\d{1,3}|(?!1[6-9]\d\d\b|20[0-3]\d\b)\d{4}|\d{5,6})[A-Za-z]?(?:\s*[-/]\s*\d{1,4}[A-Za-z]?)?`
const YEAR_HOUSE = String.raw`(?:1[6-9]\d\d|20[0-3]\d)`
const STREET_END = String.raw`(?:${STREET_SUFFIX})\b\.?(?:\s+${DIRECTION}(?![\p{L}]))?`
const US_STATES = 'AL|AK|AZ|AR|CA|CO|CT|DE|DC|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|PR|GU|VI'
const AU_STATES = 'NSW|VIC|QLD|SA|WA|TAS|NT|ACT'
const DUTCH_NOT = 'IN|AT|ON|OF|TO|BY|OR|AN|AS|IS|IT|NO|SO|UP|US|HE|WE|ME|MY|AM|PM|AD|BC|ST|ND|RD|TH'
const MONTHS = 'january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec'

/** Every pattern that can hold an address or a contact detail, most specific first. */
const PATTERNS: RegExp[] = [
  /(?<![\p{L}0-9._%+-])[\p{L}0-9._%+-]{1,64}@[\p{L}0-9-]{1,63}(?:\.[\p{L}0-9-]{1,63}){0,4}\.[\p{L}]{2,24}/giu,
  /(?<![\p{L}0-9._%+-])[\p{L}0-9._%+-]{1,64}\s*(?:\[at\]|\(at\))\s*[\p{L}0-9.-]{1,120}\s*(?:\[dot\]|\(dot\))\s*[\p{L}]{2,24}\b/giu,
  /\b(?:https?:\/\/)?(?:www\.)?(?:facebook|instagram|twitter|x|tiktok|linkedin|snapchat|threads)\.com\/[\w.\-/?=&%]+/gi,
  /\b(?:p\.?\s*o\.?|post\s+office)\s*box\s*#?\s*\d+[a-z]?\b/gi,
  /\b(?:rural\s+route|r\.\s*r\.|rr|r\.?f\.?d\.?|hc|star\s+route)\s*#?\s*\d+(?:\s*,?\s*box\s*#?\s*\d+[a-z]?)?\b/gi,
  /\bbox\s*#?\s*\d+[a-z]?\b/gi,
  /\b(?:apartment|apt|unit|suite|ste|lot|space|spc|room|rm|bldg|building|floor|flat|trailer)\s*\.?\s*#?\s*[a-z]?\d+[a-z]?\b/gi,
  /(?:^|[\s(,])#\s?\d+[a-z]?\b/gi,
  /\b[nsew]\s?\d{3,6}\s+(?:county\s+(?:road|rd|highway|hwy|trunk)|state\s+(?:road|rd|highway|hwy|route)|co\.?\s*(?:rd|hwy)|highway|hwy|road|rd|route|rte|town\s+(?:road|line))\s*[a-z0-9]{0,4}\b/gi,
  new RegExp(String.raw`\b${HOUSE}\s+(?:(?:u\.?s\.?|state|county|co\.?|interstate|i-?)\s+)?(?:highway|hwy|route|rte|road|rd|farm\s+to\s+market|fm)\s*[-#]?\s*\d{1,4}[a-z]?\b`, 'gi'),
  new RegExp(String.raw`\b${HOUSE}\s+(?:${DIRECTION}\s+)?(?:(?:${NAME_WORD}\s+){0,4}|(?:${LOWER_WORD}\s+){1,2})${STREET_END}`, 'gu'),
  new RegExp(String.raw`\b${YEAR_HOUSE}\s+(?:${DIRECTION}\s+)?(?:${NAME_WORD}\s+){1,4}${STREET_END}`, 'gu'),
  /\b[\p{L}][\p{L}'-]*(?:straße|strasse|str\.|weg|gasse|platz|allee|laan|straat|gatan|vägen|vej|gade)\s+\d{1,5}[a-z]?\b/giu,
  /\b(?:rue|chemin|calle|avenida|via|viale|piazza|rua|travessa)\s+(?:(?:de|del|la|le|des|du|da|do|dos|di)\s+)?[\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*){0,3}\s*,?\s+\d{1,5}\b/giu,
  /\b\d{1,5}\s*,?\s+(?:rue|chemin|calle|avenida|via|viale|piazza|rua)\s+(?:(?:de|del|la|le|des|du|da|do|dos|di)\s+)?[\p{L}][\p{L}'-]*(?:\s+[\p{L}][\p{L}'-]*){0,3}/giu,
  /\b(?:resid(?:es|ed|ing)|liv(?:es|ed|ing)|located|address(?:ed)?)\s+(?:at|is|:)\s+\d[^,.;\n]{0,60}/gi,
  /(?:\+|\b00)\s?\d{1,3}(?:[\s.\-]?\(?\d{1,4}\)?){2,5}\d\b/g,
  /\(\d{3}\)\s*\d{3}[\s.\-]\d{4}\b/g,
  /\b\d{3}[\s.\-]\d{3}[\s.\-]\d{4}\b/g,
  /\b1[\s.\-]\d{3}[\s.\-]\d{3}[\s.\-]\d{4}\b/g,
  /\b(?:phone|tel|telephone|call|cell|fax|mobile|ph)\.?\s*:?\s*\(?\d[\d\s.\-()]{5,16}\d\b/gi,
  /\b\d{3}[.\-]\d{4}\b(?=\s|[.,;)]|$)/g,
  new RegExp(String.raw`\b(?:${US_STATES})\.?,?\s+\d{5}(?:-\d{4})?\b`, 'g'),
  /\b\d{5}-\d{4}\b/g,
  /\b\d{5}\b(?![\s,]*(?:years?|yrs?|people|persons|residents|inhabitants|acres|copies|miles|feet|ft|members|men|women|soldiers|troops|dollars|tons|head|votes|square|pounds|lbs|bushels))/gi,
  /\b[abceghjklmnprstvxy]\d[abceghjklmnprstvwxyz][\s-]?\d[abceghjklmnprstvwxyz]\d\b/gi,
  /\b(?:GIR ?0AA|[A-PR-UWYZ](?:\d{1,2}|[A-HK-Y]\d{1,2}|\d[A-HJKPS-UW]|[A-HK-Y]\d[ABEHMNPRV-Y]))\s?\d[ABD-HJLNP-UW-Z]{2}\b/g,
  new RegExp(String.raw`\b(?:${AU_STATES})\s+\d{4}\b`, 'g'),
  new RegExp(String.raw`\b[1-9]\d{3}\s?(?!${DUTCH_NOT})[A-Z]{2}\b(?=[\s,.;)]|$)`, 'g'),
  /\b\d{5}-\d{3}\b/g,
  /〒\s?\d{3}-?\d{4}/g,
  /\b[1-9]\d{2}\s\d{3}\b/g,
  /\b(?:D|A|F|CH|NL|B|L|DK|S|N|FIN|PL|CZ)-\d{4,5}\b/g,
  /-?\d{1,3}\.\d{2,}\s*°?\s*[nsew]?\s*[,;/ ]\s*-?\d{1,3}\.\d{2,}\s*°?\s*[nsew]?/gi,
  /\d{1,3}\s*°\s*\d{1,2}\s*['′]\s*(?:\d{1,2}(?:\.\d+)?\s*["″]\s*)?[nsew]\s*,?\s*\d{1,3}\s*°\s*\d{1,2}\s*['′]\s*(?:\d{1,2}(?:\.\d+)?\s*["″]\s*)?[nsew]/gi,
  /\b(?:lat(?:itude)?|lon(?:gitude)?|lng)\s*[:=]?\s*-?\d{1,3}\.\d{2,}/gi,
  /(?:^|[\s(])@[a-z0-9_.]{2,30}\b/gi,
]

const COLLAPSE = /(?:\[removed\][\s,;]*){2,}/g

/**
 * Removes every street address, PO box, rural route, unit number, postcode, phone number, email address, social
 * handle and coordinate finer than city level from free text. Runs on every value before it is stored or shown.
 */
export function redactContact(text: string): string
export function redactContact(text: string | null | undefined): string | null
export function redactContact(text: string | null | undefined) {
  if (text == null) return null
  let out = String(text)
  for (const pattern of PATTERNS) out = out.replace(pattern, match => `${/^[\s(,]/.test(match) ? match[0] : ''}${REDACTED}`)
  return out.replace(COLLAPSE, `${REDACTED} `).replace(/[ \t]{2,}/g, ' ').trim()
}

/** True when text still holds anything redactContact would remove. */
export function hasContact(text: string | null | undefined) {
  if (!text) return false
  return redactContact(text) !== String(text).replace(/[ \t]{2,}/g, ' ').trim()
}

/** Cuts full dates down to the year ("born March 3, 1985" → "born 1985"); used on anything said about a living person. */
export function redactFullDates(text: string): string
export function redactFullDates(text: string | null | undefined): string | null
export function redactFullDates(text: string | null | undefined) {
  if (text == null) return null
  return String(text)
    .replace(new RegExp(String.raw`\b(?:${MONTHS})\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+(\d{4})\b`, 'gi'), '$1')
    .replace(new RegExp(String.raw`\b\d{1,2}(?:st|nd|rd|th)?\s+(?:of\s+)?(?:${MONTHS})\.?,?\s+(\d{4})\b`, 'gi'), '$1')
    .replace(new RegExp(String.raw`\b(?:${MONTHS})\.?,?\s+(\d{4})\b`, 'gi'), '$1')
    .replace(/\b(\d{4})-\d{2}-\d{2}\b/g, '$1')
    .replace(/\b(\d{4})-(?:0[1-9]|1[0-2])\b/g, '$1')
    .replace(/\b\d{1,2}[/.]\d{1,2}[/.](\d{4})\b/g, '$1')
}

const URLISH = /^(?:https?:\/\/|\/)\S*$/i
const KEYISH = /^(?:[\p{L}\p{M}'. _-]+-\d+|\d{4}(?:-\d{2}(?:-\d{2})?)?|[A-Za-z]{1,4}\d{6,12}|[\w.-]{1,40})$/u

/** Deep-cleans a parsed JSON value: every string that is not a link, key or single token goes through redactContact. */
export function redactJson<T>(value: T): T {
  if (typeof value === 'string') return (URLISH.test(value) || (KEYISH.test(value) && !/@|\d{3}[.\-]\d{3}[.\-]\d{4}|^\d{5}(?:-\d{4})?$/.test(value)) ? value : redactContact(value)) as T
  if (Array.isArray(value)) return value.map(item => redactJson(item)) as T
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, redactJson(item)])) as T
  return value
}
