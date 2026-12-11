import { memo } from 'react'
import { CARD_HEIGHT, CARD_WIDTH } from '../../lib/genealogy/layout'
import { lifespan, type Person } from '../../lib/genealogy/types'

export const NO_PHOTO_URL = '/images/genealogy/no-photo.svg'

export type CardData = {
  person: Person
  name: string
  maiden: string | null
  city: string | null
  relation: string
  sources: number
  confidence: 'High' | 'Medium' | 'Low'
  photoUrl: string | null
}

/** Greedy word wrap by an average character width; good enough for card text at a fixed font size. */
export function wrap(text: string, maxChars: number, maxLines: number) {
  const words = text.split(/\s+/).filter(Boolean)
  const lines: string[] = []
  let line = ''
  for (const word of words) {
    const next = line ? `${line} ${word}` : word
    if (next.length <= maxChars) { line = next; continue }
    if (line) lines.push(line)
    line = word.length > maxChars ? `${word.slice(0, maxChars - 1)}…` : word
    if (lines.length === maxLines) break
  }
  if (line && lines.length < maxLines) lines.push(line)
  if (lines.length === maxLines && words.join(' ').length > lines.join(' ').length) lines[maxLines - 1] = `${lines[maxLines - 1].replace(/[\s.,;:]+$/, '').slice(0, maxChars - 1)}…`
  return lines
}

export type CardLevel = 'full' | 'compact' | 'dot'

export const cardLevel = (scale: number): CardLevel => scale >= 0.5 ? 'full' : scale >= 0.25 ? 'compact' : 'dot'

type Props = {
  data: CardData
  x: number
  y: number
  level: CardLevel
  root: boolean
  focused: boolean
  highlighted: boolean
  domId: string
}

/** One person on the chart: 220 x 280 with the 96 x 96 silhouette, or a half-size silhouette and name, or a dot. */
export const PersonCard = memo(function PersonCard({ data, x, y, level, root, focused, highlighted, domId }: Props) {
  const { person } = data
  const classes = ['gn-card', person.living ? 'is-living' : '', root ? 'is-root' : '', focused ? 'is-focused' : '', highlighted ? 'is-path' : '', person.status === 'candidate' ? 'is-candidate' : ''].filter(Boolean).join(' ')
  const label = `${data.name}, ${lifespan(person)}, ${data.relation}`
  if (level === 'dot') {
    return <g id={domId} className={classes} transform={`translate(${x} ${y})`} data-person={person.id} role="button" aria-label={label}>
      <circle r={26} className="gn-card-dot"/>
      <title>{data.name}</title>
      <text className="gn-card-dot-label" y={-38} textAnchor="middle">{data.name}</text>
    </g>
  }
  if (level === 'compact') {
    const w = CARD_WIDTH / 2
    const h = CARD_HEIGHT / 2
    return <g id={domId} className={classes} transform={`translate(${x} ${y})`} data-person={person.id} role="button" aria-label={label}>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={10} className="gn-card-box"/>
      <image href={data.photoUrl ?? NO_PHOTO_URL} x={-24} y={-h / 2 + 10} width={48} height={48} preserveAspectRatio="xMidYMid slice"/>
      {wrap(data.name, 15, 2).map((line, i) => <text key={i} className="gn-card-name small" x={0} y={-h / 2 + 76 + i * 15} textAnchor="middle">{line}</text>)}
      <title>{label}</title>
    </g>
  }
  const top = -CARD_HEIGHT / 2
  const nameLines = wrap(data.name, 24, 2)
  const knownLines = person.living ? ['Private'] : wrap(person.knownFor ?? '', 32, 3)
  const nameY = top + 132
  const maidenY = nameY + nameLines.length * 17
  const lifeY = maidenY + (data.maiden ? 15 : 0)
  return <g id={domId} className={classes} transform={`translate(${x} ${y})`} data-person={person.id} role="button" aria-label={label}>
    <rect x={-CARD_WIDTH / 2} y={top} width={CARD_WIDTH} height={CARD_HEIGHT} rx={16} className="gn-card-box"/>
    <image href={data.photoUrl ?? NO_PHOTO_URL} x={-48} y={top + 12} width={96} height={96} preserveAspectRatio="xMidYMid slice"/>
    {nameLines.map((text, i) => <text key={`n${i}`} className="gn-card-name" x={0} y={nameY + i * 17} textAnchor="middle">{text}</text>)}
    {data.maiden && <text className="gn-card-sub" x={0} y={maidenY} textAnchor="middle">({data.maiden})</text>}
    <text className="gn-card-sub" x={0} y={lifeY} textAnchor="middle">{lifespan(person)}{data.city ? ` · ${data.city}` : ''}</text>
    <text className="gn-card-rel" x={0} y={lifeY + 17} textAnchor="middle">{data.relation}</text>
    {knownLines.map((text, i) => <text key={`k${i}`} className={`gn-card-known${person.living ? ' private' : ''}`} x={0} y={lifeY + 36 + i * 14} textAnchor="middle">{text}</text>)}
    <g transform={`translate(${-CARD_WIDTH / 2 + 12} ${CARD_HEIGHT / 2 - 26})`}>
      <rect width={58} height={18} rx={9} className={`gn-card-badge ${data.confidence.toLowerCase()}`}/>
      <text x={29} y={13} textAnchor="middle" className="gn-card-badge-text">{data.confidence}</text>
    </g>
    <text className="gn-card-sub" x={CARD_WIDTH / 2 - 12} y={CARD_HEIGHT / 2 - 13} textAnchor="end">{data.sources} {data.sources === 1 ? 'source' : 'sources'}</text>
    <title>{label}</title>
  </g>
})
