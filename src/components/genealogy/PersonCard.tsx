import { memo } from 'react'
import { CARD_HEIGHT, CARD_WIDTH } from '../../lib/genealogy/layout'
import { lifespan, type Person, type PersonResearch } from '../../lib/genealogy/types'
import { RESEARCH_STATUS_LABELS, VERIFICATION_LABELS, type Verification } from '../../lib/genealogy/verify'

export const NO_PHOTO_URL = '/images/genealogy/no-photo.svg'

export type CardData = {
  person: Person
  name: string
  maiden: string | null
  city: string | null
  relation: string
  sources: number
  verification: Verification
  conflicts: number
  research: PersonResearch | null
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
  const classes = ['gn-card', person.living ? 'is-living' : '', root ? 'is-root' : '', focused ? 'is-focused' : '', highlighted ? 'is-path' : '', person.status === 'candidate' ? 'is-candidate' : '', data.conflicts ? 'is-conflict' : ''].filter(Boolean).join(' ')
  const research = data.research ? RESEARCH_STATUS_LABELS[data.research] : null
  const label = `${data.name}, ${lifespan(person)}, ${data.relation}, ${VERIFICATION_LABELS[data.verification]}${data.conflicts ? `, ${data.conflicts} ${data.conflicts === 1 ? 'conflict' : 'conflicts'} to review` : ''}${research ? `, research: ${research}` : ''}`
  const conflictMark = data.conflicts > 0 && <g className="gn-card-conflict" aria-hidden><circle r={11}/><text y={4} textAnchor="middle">!</text></g>
  if (level === 'dot') {
    return <g id={domId} className={classes} transform={`translate(${x} ${y})`} data-person={person.id} role="button" aria-label={label}>
      <circle r={26} className="gn-card-dot"/>
      <title>{data.name}</title>
      <text className="gn-card-dot-label" y={-38} textAnchor="middle">{data.name}</text>
      {conflictMark && <g transform="translate(20 -20)">{conflictMark}</g>}
    </g>
  }
  if (level === 'compact') {
    const w = CARD_WIDTH / 2
    const h = CARD_HEIGHT / 2
    return <g id={domId} className={classes} transform={`translate(${x} ${y})`} data-person={person.id} role="button" aria-label={label}>
      <rect x={-w / 2} y={-h / 2} width={w} height={h} rx={10} className="gn-card-box"/>
      <image href={data.photoUrl ?? NO_PHOTO_URL} x={-24} y={-h / 2 + 10} width={48} height={48} preserveAspectRatio="xMidYMid slice"/>
      {wrap(data.name, 15, 2).map((line, i) => <text key={i} className="gn-card-name small" x={0} y={-h / 2 + 76 + i * 15} textAnchor="middle">{line}</text>)}
      {conflictMark && <g transform={`translate(${w / 2 - 12} ${-h / 2 + 12})`}>{conflictMark}</g>}
      <title>{label}</title>
    </g>
  }
  const top = -CARD_HEIGHT / 2
  const minor = !!person.possibleMinor
  const city = minor ? null : data.city
  const nameLines = wrap(data.name, 24, 2)
  const knownLines = minor ? [] : wrap(person.knownFor ?? '', 32, 3)
  const nameY = top + 132
  const maidenY = nameY + nameLines.length * 17
  const lifeY = maidenY + (data.maiden ? 15 : 0)
  return <g id={domId} className={classes} transform={`translate(${x} ${y})`} data-person={person.id} role="button" aria-label={label}>
    <rect x={-CARD_WIDTH / 2} y={top} width={CARD_WIDTH} height={CARD_HEIGHT} rx={16} className="gn-card-box"/>
    <image href={data.photoUrl ?? NO_PHOTO_URL} x={-48} y={top + 12} width={96} height={96} preserveAspectRatio="xMidYMid slice"/>
    {nameLines.map((text, i) => <text key={`n${i}`} className="gn-card-name" x={0} y={nameY + i * 17} textAnchor="middle">{text}</text>)}
    {data.maiden && !minor && <text className="gn-card-sub" x={0} y={maidenY} textAnchor="middle">({data.maiden})</text>}
    <text className="gn-card-sub" x={0} y={lifeY} textAnchor="middle">{lifespan(person)}{city ? ` · ${city}` : ''}</text>
    <text className="gn-card-rel" x={0} y={lifeY + 17} textAnchor="middle">{data.relation}</text>
    {knownLines.map((text, i) => <text key={`k${i}`} className="gn-card-known" x={0} y={lifeY + 36 + i * 14} textAnchor="middle">{text}</text>)}
    {conflictMark && <g transform={`translate(${CARD_WIDTH / 2 - 18} ${top + 18})`}>{conflictMark}</g>}
    {research && data.research !== 'verified' && <text className={`gn-card-status ${data.research}`} x={0} y={CARD_HEIGHT / 2 - 34} textAnchor="middle">{research}</text>}
    <g transform={`translate(${-CARD_WIDTH / 2 + 12} ${CARD_HEIGHT / 2 - 26})`}>
      <rect width={70} height={18} rx={9} className={`gn-card-badge ${data.verification}`}/>
      <text x={35} y={13} textAnchor="middle" className="gn-card-badge-text">{VERIFICATION_LABELS[data.verification]}</text>
    </g>
    {!minor && <text className="gn-card-sub" x={CARD_WIDTH / 2 - 12} y={CARD_HEIGHT / 2 - 13} textAnchor="end">{data.sources} {data.sources === 1 ? 'source' : 'sources'}</text>}
    <title>{label}</title>
  </g>
})
