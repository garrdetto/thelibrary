import { test } from 'node:test'
import assert from 'node:assert/strict'
import { browserPlaces, captionMatches, isMp4, numbersOnly, pieceBytes, pieces, readPosts, typingSteps, videoFileName } from './tiktok-job.mjs'

const profileItem = { id: '7300000000000000001', desc: 'Every Kwik Trip #wisconsin', createTime: 1798500000, author: { uniqueId: 'MapTester' }, stats: { playCount: 1200, diggCount: 90, commentCount: 7, shareCount: 12, collectCount: 4 }, video: { duration: 75, playAddr: 'https://v.example/a.mp4', cover: 'https://p.example/a.jpg' } }

test('the profile and TikTok Studio answers read as the same post', () => {
  const [profile] = readPosts({ itemList: [profileItem] }, 'maptester')
  const [studio] = readPosts({ data: { item_list: [{ item_id: '7300000000000000001', desc: 'Every Kwik Trip #wisconsin', create_time: '1798500000', duration: 75000, play_count: '1200', like_count: '90', comment_count: '7', share_count: '12', favorite_count: '4', cover_url: ['https://p.example/a.jpg'], play_addr: { url_list: ['https://v.example/a.mp4'] } }] } })
  assert.deepEqual(numbersOnly(studio), numbersOnly(profile))
  assert.equal(profile.createdAt, 1798500000000)
  assert.equal(studio.play, profile.play)
})

test('other people’s posts, junk and unsafe links are ignored', () => {
  assert.deepEqual(readPosts({ itemList: [{ ...profileItem, author: { uniqueId: 'someoneelse' } }] }, 'maptester'), [])
  assert.deepEqual(readPosts({ itemList: [{ id: '12' }, null, 'x', { id: '7300000000000000001', desc: 'no numbers' }] }), [])
  assert.equal(readPosts([{ ...profileItem, video: { playAddr: 'http://plain.example/a.mp4' } }])[0].play, null)
})

test('hashtags are typed as their own steps so TikTok links them', () => {
  assert.deepEqual(typingSteps('Tag him #wisconsin #fyp'), [{ text: 'Tag him ' }, { tag: '#wisconsin' }, { tag: '#fyp' }])
  assert.ok(captionMatches('Tag him #wisconsin  #fyp \n', 'Tag him #wisconsin #fyp'))
  assert.ok(!captionMatches('video.mp4Tag him #wisconsin', 'Tag him #wisconsin'))
})

test('file names are safe on Windows and pieces cover the file once', () => {
  assert.equal(videoFileName('Every <Buc-ee\'s>: "TX"?', '12345678-aaaa'), 'Every Bucees TX 12345678.mp4')
  assert.match(videoFileName('???', '12345678-aaaa'), /^Map /)
  assert.deepEqual(pieces(pieceBytes + 5), [[0, pieceBytes], [pieceBytes, pieceBytes + 5]])
  assert.equal(isMp4(Buffer.concat([Buffer.alloc(4), Buffer.from('ftypisom1234')])), true)
  assert.equal(isMp4(Buffer.from('<html>blocked</html>')), false)
})

test('the sign-in window opens the same browser the worker uses', () => {
  const env = { ProgramFiles: 'C:\\Program Files', LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }
  assert.deepEqual(browserPlaces('chrome', env), ['C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe', 'C:\\Users\\x\\AppData\\Local\\Google\\Chrome\\Application\\chrome.exe'])
  assert.match(browserPlaces('msedge', env)[0], /msedge\.exe$/)
  assert.deepEqual(browserPlaces('chrome', { ...env, TIKTOK_BROWSER: 'here' }), ['here'])
})
