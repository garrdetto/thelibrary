/**
 * What each wearable piece is cut from. `keep` picks the connected parts of the source mesh, `cut` trims it (positive stays), `even` smooths that line, `hides` is
 * how far off the skin it still covers the body (metres), `stiff` ties it to one joint, `maps` names its pictures for `people-textures.mjs`.
 */
const top = ({ low }) => low > -1 && low < 6
const trousers = ({ low, high }) => low < -5 && high < 3
const SLEEVE = /^(upperArm|foreArm|hand|finger)/

/** Metres up a leg from the knee, on whichever side the point is. */
const aboveKnee = (by) => ({ p }, j) => p[1] - (p[0] > 0 ? j.shinL : j.shinR)[1] - by
/** Open at the armhole, along the line where the arm takes over from the chest. */
const sleeveless = (hold) => ({ joint }) => hold - joint(SLEEVE)

export const PIECES = {
  'tee': { from: 'male_casualsuit06', keep: top, hides: 0.07 },
  'tee-fitted': { from: 'female_casualsuit01', sex: 'f', keep: top, hides: 0.07 },
  'longsleeve': { from: 'male_casualsuit02', keep: top, hides: 0.07 },
  'shirt': { from: 'male_casualsuit03', keep: top, hides: 0.07 },
  'shirt-fitted': { from: 'female_elegantsuit01', sex: 'f', keep: ({ low }) => low > 0, hides: 0.07 },
  'polo': { from: 'namuhekam_male_polo_shirt', hides: 0.07 },
  'sweater': { from: 'toigo_fisherman_sweater', hides: 0.07 },
  'tank': { from: 'male_casualsuit06', keep: top, cut: sleeveless(0.3), even: 10, hides: 0.07 },
  'tank-fitted': { from: 'toigo_camisole_top', sex: 'f', hides: 0.05 },
  'jacket': { from: 'male_casualsuit05', keep: ({ low, high, faces }) => faces > 1000 && low > -1 && high < 7.1, hides: 0.1 },
  'jacket-inner': { from: 'male_casualsuit05', keep: ({ faces }) => faces < 400, hides: 0.05 },
  'vest': { from: 'male_casualsuit05', keep: ({ low, high, faces }) => faces > 1000 && low > -1 && high < 7.1, cut: sleeveless(0.42), even: 10, hides: 0.1 },
  'suit-jacket': { from: 'male_elegantsuit01', keep: ({ low }) => low > 0, hides: 0.1 },
  'jeans': { from: 'male_casualsuit03', keep: trousers, hides: 0.08 },
  'jeans-fitted': { from: 'female_casualsuit01', sex: 'f', keep: trousers, hides: 0.08 },
  'trousers': { from: 'toigo_wool_pants', hides: 0.08 },
  'leggings': { from: 'female_sportsuit01', sex: 'f', keep: trousers, hides: 0.05 },
  'shorts': { from: 'male_casualsuit03', keep: trousers, cut: aboveKnee(0.035), hides: 0.08 },
  'shorts-short': { from: 'cortu_jeans_shorts', sex: 'f', hides: 0.06 },
  'bibs': { from: 'male_worksuit01', keep: ({ rank }) => rank !== 1, hides: 0.09 },
  'bib-tee': { from: 'male_worksuit01', keep: ({ rank }) => rank === 1, hides: 0.05 },
  'boots': { from: 'toigo_ankle_boots_male', hides: 0.05, rim: 1 },
  'boots-tall': { from: 'culturalibre_hero_boots_2', hides: 0.05, rim: 1 },
  'shoes': { from: 'shoes01', hides: 0.05, rim: 1 },
  'trail-shoes': { from: 'shoes02', hides: 0.05, rim: 1 },
  'gloves': { from: 'toigo_gloves_short', hides: 0.03, rim: 1 },
  'fedora': { from: 'fedora01', stiff: 'head' },
  'glasses-frames': { from: 'spamrakuen_tbm_glasses_frames_01', stiff: 'head' },
  'glasses-slim': { from: 'spamrakuen_sagerfrogs_glasses_02', stiff: 'head' },
  'glasses-wire': { from: 'spamrakuen_sagerfrogs_glasses_03', stiff: 'head' },
  'eyes': { from: 'high-poly', kind: 'eyes', keep: ({ faces }) => faces === 265 },
  'teeth': { from: 'teeth_base', kind: 'teeth' },
  ...Object.fromEntries([1, 2, 3, 4].map((n) => [`lashes-${n}`, { from: `eyelashes0${n}`, kind: 'eyelashes' }])),
  ...Object.fromEntries(['001', '002', '003', '004', '005', '006', '007', '008', '009', '010', '011', '012'].map((n, i) => [`brows-${i + 1}`, { from: `eyebrow${n}`, kind: 'eyebrows' }])),
  'beard-long': { from: 'rehmanpolanski_beard_viking' },
  'moustache': { from: 'rehmanpolanski_moustache_viking' },
  ...Object.fromEntries(['afro01', 'bob01', 'bob02', 'braid01', 'long01', 'ponytail01', 'short01', 'short02', 'short03', 'short04'].map((n) => [`hair-${n.replace(/0(\d)$/, '-$1')}`, { from: n, kind: 'hair' }])),
  'hair-messy': { from: 'cortu_short_messy_hair', kind: 'hair' },
  'hair-shaggy': { from: 'cortu_shaggy_green_hair', kind: 'hair' },
  'hair-bangs': { from: 'cortu_straight_bangs', kind: 'hair' },
  'hair-waves': { from: 'cortu_strawberry_cloud_hair', kind: 'hair' },
  'hair-blunt': { from: 'toigo_blunt_bob', kind: 'hair' },
  'hair-blunt-bangs': { from: 'toigo_blunt_bob_with_bangs', kind: 'hair' },
  'hair-curled': { from: 'toigo_curled_under_bob', kind: 'hair' },
  'hair-inverted': { from: 'toigo_inverted_bob', kind: 'hair' },
}
