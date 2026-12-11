import { fetchJson, type SourceContext } from './http.js'

export const GEONAMES_SEARCH = 'https://secure.geonames.org/searchJSON'

type Raw = { geonames?: { lat: string; lng: string; geonameId: number; name: string; adminName1?: string; countryName?: string }[] }

/** City to latitude and longitude. Without a GeoNames username the place stays unmapped (returns null). */
export async function geocode(context: SourceContext, username: string | undefined, place: { city: string | null; county: string | null; state: string | null; country: string | null }) {
  if (!username) return null
  const name = place.city ?? place.county ?? place.state
  if (!name) return null
  const params = new URLSearchParams({ q: [name, place.state, place.country].filter(Boolean).join(', '), maxRows: '1', featureClass: place.city ? 'P' : 'A', username })
  const { data } = await fetchJson<Raw>(context, 'geonames', `${GEONAMES_SEARCH}?${params}`)
  const hit = data.geonames?.[0]
  if (!hit) return null
  const lat = Number(hit.lat)
  const lon = Number(hit.lng)
  return Number.isFinite(lat) && Number.isFinite(lon) ? { lat, lon, geonamesId: hit.geonameId } : null
}
