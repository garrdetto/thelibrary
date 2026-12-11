export const SOURCE_TYPES = ['obituary', 'funeral-home', 'newspaper', 'grave-memorial', 'vital-index', 'census', 'military', 'immigration', 'church', 'public-tree', 'encyclopedia', 'archive', 'other'] as const
export type SourceType = (typeof SOURCE_TYPES)[number]

/** People-search, background-check, data-broker, reverse-lookup and contact-directory sites: built around addresses, unreliable for kinship. */
export const PEOPLE_SEARCH_DOMAINS = [
  'whitepages.com', 'spokeo.com', 'truepeoplesearch.com', 'fastpeoplesearch.com', 'beenverified.com', 'radaris.com', 'intelius.com', 'mylife.com',
  'peoplefinders.com', 'instantcheckmate.com', 'peoplelooker.com', 'truthfinder.com', 'ussearch.com', 'zabasearch.com', '411.com', 'anywho.com',
  'addresses.com', 'peoplesearchnow.com', 'thatsthem.com', 'nuwber.com', 'clustrmaps.com', 'cyberbackgroundchecks.com', 'publicrecordsnow.com',
  'searchpeoplefree.com', 'fastbackgroundcheck.com', 'peekyou.com', 'pipl.com', 'smartbackgroundchecks.com', 'usphonebook.com',
  'advancedbackgroundchecks.com', 'familytreenow.com', 'officialusa.com', 'voterrecords.com', 'rocketreach.co', 'zoominfo.com', 'idcrawl.com',
  'socialcatfish.com', 'checkpeople.com', 'persopo.com', 'locatefamily.com', 'peoplebyname.com', 'neighborwho.com', 'ownerly.com', 'veripages.com',
  'peoplesmart.com', 'publicdatausa.com', 'privateeye.com', 'peoplefinder.com', 'searchquarry.com', 'infotracer.com', 'backgroundcheck.run',
  'truepeoplefinder.com', 'peopleconnect.us', 'courtrecords.org', 'arrests.org', 'mugshots.com', 'bustednewspaper.com', 'reversephonelookup.com',
  'callersmart.com', 'spydialer.com', 'numberguru.com', 'fastpeoplesearch.io', 'quickpeopletrace.com', 'propertyshark.com', 'blockshopper.com',
  'homemetry.com', 'rehold.com', 'mylocalrecords.com', 'sortedbyname.com', 'sortedbybirthdate.com', 'centeda.com', 'cocofinder.com',
] as const

/** Social-media profiles. */
export const SOCIAL_DOMAINS = ['facebook.com', 'fb.com', 'instagram.com', 'twitter.com', 'x.com', 'tiktok.com', 'linkedin.com', 'pinterest.com', 'reddit.com', 'youtube.com', 'youtu.be', 'threads.net', 'snapchat.com', 'nextdoor.com', 'myspace.com', 'tumblr.com', 'vk.com', 'bsky.app', 'mastodon.social'] as const

/** Sources behind a login, paywall or CAPTCHA. */
export const LOGIN_DOMAINS = ['ancestry.com', 'ancestry.co.uk', 'ancestry.ca', 'ancestry.com.au', 'ancestry.de', 'newspapers.com', 'genealogybank.com', 'myheritage.com', 'findmypast.com', 'findmypast.co.uk', 'fold3.com', 'newspaperarchive.com', 'classmates.com', 'archives.com', 'mooseroots.com'] as const

const KNOWN_TYPES: [string, SourceType][] = [
  ['findagrave.com', 'grave-memorial'], ['billiongraves.com', 'grave-memorial'], ['interment.net', 'grave-memorial'], ['legacy.com', 'obituary'], ['tributearchive.com', 'obituary'],
  ['echovita.com', 'obituary'], ['wikitree.com', 'public-tree'], ['geni.com', 'public-tree'], ['werelate.org', 'public-tree'], ['familysearch.org', 'public-tree'],
  ['wikipedia.org', 'encyclopedia'], ['wikidata.org', 'encyclopedia'], ['britannica.com', 'encyclopedia'], ['loc.gov', 'newspaper'], ['chroniclingamerica.loc.gov', 'newspaper'],
  ['archives.gov', 'archive'], ['nara.gov', 'archive'], ['freebmd.org.uk', 'vital-index'], ['freecen.org.uk', 'census'], ['freereg.org.uk', 'church'], ['ssdi-search.com', 'vital-index'],
  ['trove.nla.gov.au', 'newspaper'], ['paperspast.natlib.govt.nz', 'newspaper'], ['europeana.eu', 'archive'], ['dp.la', 'archive'], ['nps.gov', 'archive'], ['usgwarchives.net', 'archive'],
  ['usgenweb.org', 'archive'], ['cwgc.org', 'military'], ['nps.gov/civilwar', 'military'], ['ellisisland.org', 'immigration'], ['statueofliberty.org', 'immigration'],
]

const MULTI_PART_TLDS = new Set(['co.uk', 'org.uk', 'ac.uk', 'gov.uk', 'com.au', 'net.au', 'org.au', 'gov.au', 'nla.gov.au', 'co.nz', 'govt.nz', 'org.nz', 'co.jp', 'com.br', 'co.za', 'com.mx', 'co.in', 'gc.ca'])

export type PolicyResult = { allowed: true; host: string; publisher: string; knownType: SourceType | null } | { allowed: false; host: string | null; reason: string }

const hostOf = (raw: string) => {
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    return { url, host: url.hostname.toLowerCase().replace(/^www\d?\./, '').replace(/\.$/, '') }
  } catch {
    return null
  }
}

const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/** The registrable domain of a host ("www.nps.gov" → "nps.gov", "news.bbc.co.uk" → "bbc.co.uk"): one publisher per domain. */
export function publisherOf(hostOrUrl: string) {
  const host = (hostOf(hostOrUrl)?.host ?? hostOrUrl).toLowerCase().replace(/^www\d?\./, '')
  const parts = host.split('.').filter(Boolean)
  if (parts.length <= 2) return parts.join('.')
  const lastTwo = parts.slice(-2).join('.')
  const lastThree = parts.slice(-3).join('.')
  if (MULTI_PART_TLDS.has(lastThree)) return parts.slice(-4).join('.')
  if (MULTI_PART_TLDS.has(lastTwo)) return lastThree
  return lastTwo
}

/**
 * The source policy, applied on the server to every evidence item from every path: people-search, data-broker,
 * reverse-lookup and contact-directory sites, social media and anything behind a login, paywall or CAPTCHA are denied.
 */
export function classifySource(raw: string | null | undefined): PolicyResult {
  if (!raw) return { allowed: false, host: null, reason: 'no link' }
  const parsed = hostOf(raw)
  if (!parsed) return { allowed: false, host: null, reason: 'not a web link' }
  const { url, host } = parsed
  if (!host.includes('.') || /^\d+(\.\d+){3}$/.test(host) || host.includes(':') || host === 'localhost' || host.endsWith('.local') || host.endsWith('.internal')) return { allowed: false, host, reason: 'not a public site' }
  if (url.username || url.password) return { allowed: false, host, reason: 'link carries a sign-in' }
  if (PEOPLE_SEARCH_DOMAINS.some(domain => within(host, domain))) return { allowed: false, host, reason: 'people-search or data-broker site' }
  if (SOCIAL_DOMAINS.some(domain => within(host, domain))) return { allowed: false, host, reason: 'social media' }
  if (LOGIN_DOMAINS.some(domain => within(host, domain))) return { allowed: false, host, reason: 'behind a login or paywall' }
  const path = `${url.pathname}${url.search}`.toLowerCase()
  if (/(?:^|[/?&=_-])(?:login|log-in|signin|sign-in|signup|subscribe|paywall|captcha|checkout|account)(?:[/?&=._-]|$)/.test(path)) return { allowed: false, host, reason: 'behind a login or paywall' }
  if (within(host, 'familysearch.org') && !/^\/(?:[a-z]{2}\/)?wiki\//.test(url.pathname)) return { allowed: false, host, reason: 'behind a login or paywall' }
  const knownType = KNOWN_TYPES.find(([domain]) => domain.includes('/') ? `${host}${url.pathname}`.startsWith(domain) : within(host, domain))?.[1] ?? null
  return { allowed: true, host, publisher: publisherOf(host), knownType }
}

export const isAllowedSource = (url: string | null | undefined) => classifySource(url).allowed

/** The denylist as plain text, for the PC worker's prompt. */
export function denylistText() {
  return [...PEOPLE_SEARCH_DOMAINS, ...SOCIAL_DOMAINS, ...LOGIN_DOMAINS].join(', ')
}

const STOP = new Set(['the', 'a', 'an', 'and', 'of', 'in', 'on', 'at', 'to', 'for', 'was', 'is', 'he', 'she', 'his', 'her', 'by', 'with', 'from', 'as', 'be', 'are', 'were'])

function shingles(text: string, size = 3) {
  const words = text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, ' ').split(/\s+/).filter(word => word && !STOP.has(word))
  const out = new Set<string>()
  if (words.length < size) { if (words.length) out.add(words.join(' ')); return out }
  for (let index = 0; index + size <= words.length; index++) out.add(words.slice(index, index + size).join(' '))
  return out
}

/** Normalized-text similarity of two excerpts (word 3-gram Jaccard, or containment when one is a cut of the other). */
export function textSimilarity(a: string | null | undefined, b: string | null | undefined) {
  if (!a || !b) return 0
  const left = shingles(a)
  const right = shingles(b)
  if (!left.size || !right.size) return 0
  let shared = 0
  for (const item of left) if (right.has(item)) shared++
  const jaccard = shared / (left.size + right.size - shared)
  const containment = shared / Math.min(left.size, right.size)
  return Math.max(jaccard, containment >= 0.8 && Math.min(left.size, right.size) >= 4 ? containment : 0)
}

export const SYNDICATED_SIMILARITY = 0.6

export type EvidenceRef = { url?: string | null; publisher?: string | null; provider?: string | null; excerpt?: string | null }

/**
 * How many independent sources support a fact. Different publishers or providers count separately; the same publisher
 * counts once, and copies of the same text (a syndicated or copied obituary) count once wherever they appear.
 */
export function independentCount(items: readonly EvidenceRef[]) {
  const keys = items.map(item => item.publisher || (item.url ? publisherOf(item.url) : null) || item.provider || 'unknown')
  const parent = items.map((_, index) => index)
  const find = (index: number): number => parent[index] === index ? index : (parent[index] = find(parent[index]))
  const join = (a: number, b: number) => { parent[find(a)] = find(b) }
  for (let i = 0; i < items.length; i++) for (let j = i + 1; j < items.length; j++) {
    if (keys[i] === keys[j] || textSimilarity(items[i].excerpt, items[j].excerpt) >= SYNDICATED_SIMILARITY) join(i, j)
  }
  return new Set(items.map((_, index) => find(index))).size
}
