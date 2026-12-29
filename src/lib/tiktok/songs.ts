import type { Song } from './project.js'

export const songMoods = ['hype', 'funny', 'dark', 'wholesome'] as const
export type SongMood = (typeof songMoods)[number]
/** `fit` is how well it suits a fast route map (1 to 10); `videos` is how many TikToks use it, when a source says so. */
export type TrendSong = Song & { fit: number; moods: SongMood[]; take: string; videos: number | null; chart: number | null; from: string }
export type SongList = { songs: TrendSong[]; checkedAt: number; live: boolean }

const counted = 'The Influencer Program count, Dec 28, 2026'

/** The list the page starts with. "Check again" replaces it with a live search. */
export const startingSongs: SongList = {
  checkedAt: Date.UTC(2026, 11, 28), live: false,
  songs: [
    { title: 'Boom Clap (sped up)', artist: 'Charli XCX', fit: 10, moods: ['hype', 'funny'], videos: 4_100_000, chart: null, from: counted, take: 'My top pick. It is the biggest sound right now and the trend is quick cuts on the claps, which is what stops popping up on a map already look like.' },
    { title: 'DOD', artist: 'JT', fit: 8, moods: ['hype', 'funny'], videos: 872_000, chart: null, from: counted, take: 'Strong in the US and high energy. It is mostly a dance sound, so a map stands out in that feed.' },
    { title: 'VOGUE (feat. Tame Impala & FKA twigs)', artist: 'Don Toliver', fit: 8, moods: ['dark', 'hype'], videos: 84_000, chart: 5, from: counted, take: 'In the top 5 on Apple Music but not overused on TikTok yet, so it has room to grow. Good for the darker and more explicit maps.' },
    { title: 'You Spin Me Round (sped up)', artist: 'Dead or Alive', fit: 8, moods: ['funny', 'hype'], videos: 262_000, chart: null, from: counted, take: 'The chipmunk-dance sound. Fast, silly and instantly recognised. Fits the food and gas station maps.' },
    { title: 'My Starlight Angel', artist: 'Martina Beckley', fit: 7, moods: ['wholesome', 'dark'], videos: 635_000, chart: null, from: counted, take: 'Sounds like a sweet old record. Lovely on lighthouses and supper clubs, and funny in a creepy way on the prison map.' },
    { title: 'Famous', artist: 'Mozzy & Iamsu!', fit: 6, moods: ['funny', 'dark'], videos: 635_000, chart: null, from: counted, take: 'The trend plays it cool and then reveals the truth. Use it when the hook is a lie the map exposes, like "he said just one drink".' },
    { title: 'Kung Fu Fighting', artist: 'Carl Douglas', fit: 6, moods: ['funny'], videos: 20_000, chart: null, from: counted, take: 'Small on TikTok this week but everyone knows it. Made for the Waffle House map.' },
    { title: "Choosin' Texas", artist: 'Ella Langley', fit: 5, moods: ['wholesome'], videos: null, chart: 1, from: 'Apple Music US chart, Dec 29, 2026', take: 'Number 1 on Apple Music. Slow for a fast map, but it is the obvious choice for the Texas ones.' },
  ],
}

export function songScore(song: TrendSong, mood: SongMood | null) {
  const reach = song.videos ? Math.min(2, Math.log10(Math.max(1, song.videos / 10_000)) * 0.75) : song.chart ? Math.max(0, 1.5 - song.chart * 0.05) : 0
  return song.fit + reach + (mood && song.moods.includes(mood) ? 4 : 0)
}

/** The list for one map, best choice first. */
export function rankSongs(songs: TrendSong[], mood: SongMood | null) {
  return [...songs].sort((a, b) => songScore(b, mood) - songScore(a, mood))
}
