/** The parts of the TikTok worker that need no browser: reading TikTok's own numbers, file names and captions. */

export const pieceBytes = 8 * 1024 * 1024
export const maxWatchBytes = 120 * 1024 * 1024

const whole = value => { const number = Number(value ?? 0); return Number.isFinite(number) && number > 0 ? Math.round(number) : 0 }
const first = (...values) => values.find(value => value !== undefined && value !== null && value !== '')
const link = value => {
  if (typeof value === 'string') return /^https:\/\//.test(value) ? value : null
  if (Array.isArray(value)) return value.map(link).find(Boolean) ?? null
  return value && typeof value === 'object' ? link(value.url_list ?? value.urlList ?? value.UrlList ?? value.url) : null
}

function toPost(item) {
  const id = String(first(item.item_id, item.itemId, item.aweme_id, item.id) ?? '')
  const stats = item.statsV2 ?? item.stats ?? item.statistics ?? item
  const views = first(stats.playCount, stats.play_count, stats.view_count, stats.video_view_count)
  if (!/^\d{5,30}$/.test(id) || views === undefined) return null
  const created = whole(first(item.createTime, item.create_time, item.post_time)), video = item.video ?? {}
  const seconds = Number(first(video.duration, item.duration) ?? 0)
  return {
    id, caption: String(first(item.desc, item.title, item.caption) ?? '').slice(0, 4500), createdAt: created > 1e12 ? created : created * 1000,
    seconds: seconds > 0 ? Math.round(seconds > 1000 ? seconds / 1000 : seconds) : null,
    views: whole(views), likes: whole(first(stats.diggCount, stats.digg_count, stats.like_count)), comments: whole(first(stats.commentCount, stats.comment_count)),
    shares: whole(first(stats.shareCount, stats.share_count)), saves: whole(first(stats.collectCount, stats.collect_count, stats.favorite_count)),
    author: first(item.author?.uniqueId, item.author?.unique_id, typeof item.author === 'string' ? item.author : undefined) ?? null,
    play: link(first(video.playAddr, video.play_addr, item.play_addr, item.playAddr, video.downloadAddr, item.video_url)),
    cover: link(first(video.cover, video.originCover, video.origin_cover, item.cover_url, item.coverUrl, item.cover)),
  }
}

/** Finds every post in a TikTok answer, whichever page it came from: the profile and TikTok Studio name the same numbers differently. */
export function readPosts(body, username = null, depth = 0) {
  if (!body || typeof body !== 'object' || depth > 6) return []
  const found = new Map()
  for (const value of Array.isArray(body) ? body : Object.values(body)) {
    if (!value || typeof value !== 'object') continue
    const post = Array.isArray(value) ? null : toPost(value)
    for (const item of post ? [post] : readPosts(value, null, depth + 1)) found.set(item.id, item)
  }
  const own = username?.toLowerCase()
  return [...found.values()].filter(post => !own || !post.author || post.author.toLowerCase() === own)
}

export const numbersOnly = ({ author: _author, play: _play, cover: _cover, ...numbers }) => numbers

export function videoFileName(title, id) {
  const words = String(title).replace(/[^\p{L}\p{N} ]+/gu, '').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Map'
  return `${words} ${id.slice(0, 8)}.mp4`
}

/** The caption as typing steps: a hashtag needs a pause so TikTok turns it into a real tag, then a space to close it. */
export function typingSteps(text) {
  return text.split(/(#[\p{L}\p{N}_]+)/u).filter(part => part).flatMap(part => part.startsWith('#') ? [{ tag: part }] : part.trim() ? [{ text: part.replace(/^\s+/, '') }] : [])
}

const letters = text => String(text).toLowerCase().replace(/[^\p{L}\p{N}#]+/gu, '')
export const captionMatches = (shown, wanted) => letters(shown) === letters(wanted)

export function pieces(size) {
  return Array.from({ length: Math.ceil(size / pieceBytes) }, (_, index) => [index * pieceBytes, Math.min(size, (index + 1) * pieceBytes)])
}

export const isMp4 = bytes => bytes.length > 12 && bytes.subarray(4, 8).toString('latin1') === 'ftyp'

/** Where the browser the worker uses is installed on Windows, likeliest first. `TIKTOK_BROWSER` names it directly. */
export function browserPlaces(channel, env) {
  const file = channel === 'msedge' ? ['Microsoft', 'Edge', 'Application', 'msedge.exe'] : ['Google', 'Chrome', 'Application', 'chrome.exe']
  if (env.TIKTOK_BROWSER) return [env.TIKTOK_BROWSER]
  return [env.ProgramFiles ?? env.PROGRAMFILES, env['ProgramFiles(x86)'] ?? env['PROGRAMFILES(X86)'], env.LOCALAPPDATA].filter(Boolean).map(folder => [folder, ...file].join('\\'))
}
