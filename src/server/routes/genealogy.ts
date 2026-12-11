import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, json, readJson, requireSameOrigin } from '../http.js'
import { currentUser } from '../auth.js'
import { genealogyEnabled, genealogyViewer, notFound, setGenealogyEnabled } from '../genealogy/flag.js'
import { addEvent, addSource, createPerson, createTree, deleteEdge, deleteEvent, deletePerson, deleteTree, insertEdge, listTrees, renameTree, requirePerson, requireTree, setEdgeStatus, setRoot, treeSnapshot, updatePerson } from '../genealogy/store.js'
import { EVENT_KINDS, NAME_KINDS } from '../../lib/genealogy/types.js'
import { looksLikeStreetAddress } from '../../lib/genealogy/living.js'
import { mergePersons, scanDuplicates, validateLink } from '../genealogy/merge.js'

const bodyLimit = 64_000
const id = z.string().min(3).max(40).regex(/^[a-z]+_[a-z0-9]+$/)
const shortText = (max: number) => z.string().max(max).transform(value => value.trim()).nullable().optional()
const year = z.number().int().min(1000).max(2200).nullable().optional()
const placeText = shortText(80).refine(value => !looksLikeStreetAddress(value ?? null), 'Places are kept at city level: no street addresses.')

const nameInput = z.object({ kind: z.enum(NAME_KINDS as [typeof NAME_KINDS[number], ...typeof NAME_KINDS[number][]]), given: shortText(60), middle: shortText(60), surname: shortText(60) })
const personInput = z.object({
  sex: z.enum(['M', 'F', 'U']),
  birthYear: year,
  birthYearEst: z.boolean().optional(),
  deathYear: year,
  names: z.array(nameInput).min(1).max(6),
}).refine(value => value.names.some(name => name.surname || name.given), 'Give the person a name.')
  .refine(value => value.birthYear == null || value.deathYear == null || value.deathYear >= value.birthYear, 'The death year is before the birth year.')
const placeInput = z.object({ city: placeText, county: placeText, state: placeText, country: placeText }).nullable().optional()
const sourceInput = z.object({
  title: z.string().trim().min(1).max(300),
  url: z.string().trim().url().max(600).refine(value => /^https:\/\//.test(value), 'Links must start with https://.').nullable().optional(),
  citation: shortText(1000),
  externalId: shortText(120),
})

const action = z.discriminatedUnion('action', [
  z.object({ action: z.literal('create-tree'), name: z.string().trim().min(1).max(80) }),
  z.object({ action: z.literal('rename-tree'), treeId: id, name: z.string().trim().min(1).max(80) }),
  z.object({ action: z.literal('delete-tree'), treeId: id }),
  z.object({ action: z.literal('set-root'), treeId: id, personId: id.nullable() }),
  z.object({ action: z.literal('add-person'), treeId: id, person: personInput, relation: z.object({ kind: z.enum(['parent', 'child', 'spouse']), personId: id }).optional() }),
  z.object({ action: z.literal('update-person'), treeId: id, personId: id, person: personInput }),
  z.object({ action: z.literal('delete-person'), treeId: id, personId: id }),
  z.object({ action: z.literal('add-relationship'), treeId: id, kind: z.enum(['parent', 'child', 'spouse']), personId: id, otherId: id }),
  z.object({ action: z.literal('set-edge-status'), treeId: id, edgeId: id, status: z.enum(['confirmed', 'candidate', 'rejected']) }),
  z.object({ action: z.literal('delete-edge'), treeId: id, edgeId: id }),
  z.object({ action: z.literal('add-event'), treeId: id, personId: id, kind: z.enum(EVENT_KINDS as [typeof EVENT_KINDS[number], ...typeof EVENT_KINDS[number][]]), year, dateText: shortText(40), place: placeInput, detail: shortText(400), source: sourceInput.nullable().optional() }),
  z.object({ action: z.literal('delete-event'), treeId: id, eventId: id }),
  z.object({ action: z.literal('scan-duplicates'), treeId: id }),
  z.object({ action: z.literal('merge-persons'), treeId: id, keepId: id, dropId: id }),
  z.object({ action: z.literal('resolve-match'), treeId: id, matchId: id, status: z.literal('rejected') }),
])
export type GenealogyAction = z.input<typeof action>

async function relate(env: Env, treeId: string, kind: 'parent' | 'child' | 'spouse', personId: string, otherId: string) {
  if (personId === otherId) throw new HttpError(400, 'A person cannot be related to themselves.')
  await requirePerson(env, treeId, personId)
  await requirePerson(env, treeId, otherId)
  if (kind === 'spouse') {
    const check = await validateLink(env, treeId, 'spouse_of', personId, otherId)
    await insertEdge(env, treeId, personId, otherId, 'spouse_of', 1, 'confirmed')
    return check.flags
  }
  const [parent, child] = kind === 'parent' ? [personId, otherId] : [otherId, personId]
  const check = await validateLink(env, treeId, 'parent_of', parent, child)
  await insertEdge(env, treeId, parent, child, 'parent_of', 1, 'confirmed')
  return check.flags
}

async function handleAction(request: Request, env: Env, ownerId: string) {
  const input = action.parse(await readJson(request, bodyLimit))
  if (input.action === 'create-tree') return json({ tree: await createTree(env, ownerId, input.name) })
  const tree = await requireTree(env, ownerId, input.treeId)
  let warnings: string[] = []
  let message: string | null = null
  switch (input.action) {
    case 'rename-tree': await renameTree(env, tree.id, input.name); break
    case 'delete-tree': await deleteTree(env, tree.id); return json({ ok: true })
    case 'set-root':
      if (input.personId) await requirePerson(env, tree.id, input.personId)
      await setRoot(env, tree.id, input.personId)
      break
    case 'add-person': {
      const personId = await createPerson(env, tree.id, { ...input.person, status: 'confirmed' })
      if (input.relation) {
        try {
          warnings = await relate(env, tree.id, input.relation.kind, personId, input.relation.personId)
        } catch (error) {
          await deletePerson(env, tree.id, personId)
          throw error
        }
      }
      if (!tree.rootPersonId) await setRoot(env, tree.id, personId)
      return json({ personId, warnings, snapshot: await treeSnapshot(env, await requireTree(env, ownerId, tree.id)) })
    }
    case 'update-person': await updatePerson(env, tree.id, input.personId, { ...input.person, status: 'confirmed' }); break
    case 'delete-person': await deletePerson(env, tree.id, input.personId); break
    case 'add-relationship': warnings = await relate(env, tree.id, input.kind, input.personId, input.otherId); break
    case 'set-edge-status': await setEdgeStatus(env, tree.id, input.edgeId, input.status); break
    case 'delete-edge': await deleteEdge(env, tree.id, input.edgeId); break
    case 'add-event': {
      const sourceId = input.source ? await addSource(env, { provider: 'user', title: input.source.title, url: input.source.url ?? null, citation: input.source.citation ?? null, externalId: input.source.externalId ?? null }) : null
      await addEvent(env, tree.id, input.personId, { kind: input.kind, year: input.year, dateText: input.dateText, place: input.place, detail: input.detail, sourceId })
      break
    }
    case 'delete-event': await deleteEvent(env, tree.id, input.eventId); break
    case 'scan-duplicates': {
      const result = await scanDuplicates(env, await treeSnapshot(env, tree))
      message = result.merged || result.queued ? `Merged ${result.merged} clear ${result.merged === 1 ? 'duplicate' : 'duplicates'}; ${result.queued} to review.` : 'No likely duplicates found.'
      break
    }
    case 'merge-persons': await mergePersons(env, tree.id, input.keepId, input.dropId); break
    case 'resolve-match': {
      const result = await env.DB.prepare('UPDATE gen_match_queue SET status = ? WHERE id = ? AND tree_id = ?').bind(input.status, input.matchId, tree.id).run()
      if (!result.meta.changes) throw new HttpError(404, 'Not found.')
      break
    }
  }
  return json({ warnings, message, snapshot: await treeSnapshot(env, await requireTree(env, ownerId, tree.id)) })
}

/** /api/genealogy and /api/genealogy/*: a plain 404 unless the flag is on and the viewer is an administrator. */
export async function genealogy(request: Request, env: Env) {
  const viewer = await genealogyViewer(request, env)
  if (!viewer) return notFound()
  const url = new URL(request.url)
  const path = url.pathname.replace(/\/+$/, '')
  if (request.method === 'GET') {
    if (path === '/api/genealogy/access') return json({ ok: true, username: viewer.username, isOwner: viewer.isOwner })
    if (path === '/api/genealogy/trees') return json({ trees: await listTrees(env, viewer.id) })
    if (path === '/api/genealogy/tree') {
      const treeId = id.parse(url.searchParams.get('id'))
      return json({ snapshot: await treeSnapshot(env, await requireTree(env, viewer.id, treeId)) })
    }
    return notFound()
  }
  if (request.method !== 'POST') return notFound()
  requireSameOrigin(request)
  if (path === '/api/genealogy/action') return handleAction(request, env, viewer.id)
  return notFound()
}

const flagInput = z.object({ enabled: z.boolean() })

/**
 * /api/genealogy-flag: the owner's on/off switch. While the module is off only the owner gets an answer; once on,
 * administrators learn it is on so the console can link to it. Everyone else gets the plain 404.
 */
export async function genealogyFlag(request: Request, env: Env) {
  const user = await currentUser(request, env).catch(() => null)
  if (!user?.isAdmin) return notFound()
  const enabled = await genealogyEnabled(env)
  if (request.method === 'GET') {
    if (!user.isOwner && !enabled) return notFound()
    return json({ enabled, owner: user.isOwner })
  }
  if (request.method !== 'POST' || !user.isOwner) return notFound()
  requireSameOrigin(request)
  const input = flagInput.parse(await readJson(request, 200))
  await setGenealogyEnabled(env, input.enabled)
  return json({ enabled: input.enabled, owner: true })
}
