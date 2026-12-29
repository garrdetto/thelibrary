import type { Project } from './project.js'

/** The states the route engine knows, spelled as it spells them (`STATES` in public/map-tracer/engine.html). */
export const states = ['Alabama', 'Alaska', 'Arizona', 'Arkansas', 'California', 'Colorado', 'Connecticut', 'Delaware', 'District of Columbia', 'Florida', 'Georgia', 'Hawaii', 'Idaho', 'Illinois', 'Indiana', 'Iowa', 'Kansas', 'Kentucky', 'Louisiana', 'Maine', 'Maryland', 'Massachusetts', 'Michigan', 'Minnesota', 'Mississippi', 'Missouri', 'Montana', 'Nebraska', 'Nevada', 'New Hampshire', 'New Jersey', 'New Mexico', 'New York', 'North Carolina', 'North Dakota', 'Ohio', 'Oklahoma', 'Oregon', 'Pennsylvania', 'Rhode Island', 'South Carolina', 'South Dakota', 'Tennessee', 'Texas', 'Utah', 'Vermont', 'Virginia', 'Washington', 'West Virginia', 'Wisconsin', 'Wyoming']

/** Splits a search the way the engine does: the place is whatever follows the last " in ". */
export function splitSearch(search: string) {
  const text = search.trim(), at = text.toLowerCase().lastIndexOf(' in ')
  const what = (at > 0 ? text.slice(0, at) : text).trim(), where = (at > 0 ? text.slice(at + 4) : 'Wisconsin').trim()
  return { what, where: states.find(state => state.toLowerCase() === where.toLowerCase()) ?? where }
}

const tag = (place: string) => place.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')

/** Rewrites the words on the video and in the post that name the old place, so a map moved to another state still reads right. */
export function renamePlace(project: Project, from: string, to: string): Pick<Project, 'title' | 'hook' | 'caption' | 'hashtags'> {
  const { title, hook, caption, hashtags } = project
  if (!from || !to || from.toLowerCase() === to.toLowerCase()) return { title, hook, caption, hashtags }
  const name = new RegExp(`(?<![\\p{L}\\p{N}])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}\\p{N}])`, 'giu')
  const swap = (text: string, most: number) => text.replace(name, () => to).slice(0, most)
  return {
    title: swap(title, 70), hook: { ...hook, text: swap(hook.text, 160) }, caption: swap(caption, 1500),
    hashtags: [...new Set(hashtags.map(item => item === tag(from) ? tag(to) : item))].filter(Boolean),
  }
}
