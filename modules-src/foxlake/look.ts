/**
 * Fox Lake's picture, kept in one file so worlds built on the same engine (Tello) follow it without a copy.
 */

/**
 * A soft, even picture: a gentler sun with a stronger sky fill, so lit and shaded sides sit close together and nothing
 * falls into murk; very faint sun shadows (0.979: 30 % of the earlier 0.93's strength); a night about 32 % brighter
 * than Rack & Reel's (1.15 × 1.15); and matte characters in their own colours (plain materials, not the physically
 * based cloth, which washed people out to grey under the town's sky light).
 * The ground and roads get a share of their own colour back (`groundLift`), so the dark needle-and-moss floor under
 * the woods, slopes facing away from the sun and the ground at night never fall to a burnt-looking black.
 * People get no glow of their own by day and only a little at night (`characterLift`, `characterNightLift`): with the
 * brighter night exposure, Rack & Reel's own night glow made the hunter look lit by a spotlight of his own.
 * All of it is light levels, so it costs no draw calls, textures or shadow passes.
 */
export const FOX_LAKE_LOOK = { shadowDarkness: 0.979, key: 0.8, fill: 1.65, nightBrightness: 1.32, matteCharacters: true, characterDiffuse: 0.86, characterLift: 0, characterNightLift: 0.035, groundLift: { day: 0.22, night: 0.3 } }
/**
 * Sun and moon shadows on High detail only (`?shadows=off` leaves them out for one visit). Standard keeps the old
 * shadowless picture, lit by the sky fill, with no shadow pass.
 *
 * They were off for everyone before (the owner's call): the town's shadows came and went as you moved (casters handed to
 * a cached map by cell), cars' own shadows jumped on their bodies, and shaded asphalt read as burnt. The cascaded maps
 * (`rackreel/core/CascadedShadows.ts`) redraw every caster near you each frame, are stabilised so they don't crawl, and
 * come with the sunlit look below.
 */
export const FOX_LAKE_SHADOWS = true
/** Half Rack & Reel's shadow map: the town has far more casters, and the soft blurred shadows hide the coarser texels. */
export const FOX_LAKE_SHADOW_MAP = 1024
/** Cascaded sun shadows (High detail): each cascade's map size and how dark shade is (0 black, 1 none). */
export const FOX_LAKE_CASCADE_MAP = 2048
export const FOX_LAKE_SHADOW_DARKNESS = 0.2
/** With shadows the sun is stronger and the sky fill weaker than the soft even picture, so shade reads (Home Builder's balance). */
export const FOX_LAKE_SUNLIT = { key: 1.05, fill: 0.8, groundLift: { day: 0.08, night: 0.3 } }
/** The whole sunlit look High detail uses with shadows on. */
export const FOX_LAKE_SHADOWED_LOOK = { ...FOX_LAKE_LOOK, ...FOX_LAKE_SUNLIT, shadowDarkness: FOX_LAKE_SHADOW_DARKNESS }

/** A lighter needle-and-leaf-litter floor than the lake country's own, so the ground under the woods reads as forest floor, not scorched earth. */
export const FOX_LAKE_WOODS_FLOOR = { needles: [0.47, 0.4, 0.27], moss: [0.37, 0.44, 0.22] }
