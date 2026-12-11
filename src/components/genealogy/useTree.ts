import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { BridgeStatus, JobSummary, Person, TreeSnapshot, Tree } from '../../lib/genealogy/types'
import { getTree, getTrees, postAction } from './api'

const TREE_PREF = 'genealogy:tree'

type RunResult = { ran: number; nextAt: number | null; now: number; people: number; jobs: JobSummary; bridge?: BridgeStatus }

export type TreeState =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'ready'; trees: Tree[]; snapshot: TreeSnapshot | null }

export function useTree() {
  const [status, setStatus] = useState<TreeState>({ state: 'loading' })
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)

  const load = useCallback(async (preferred?: string | null) => {
    try {
      const trees = await getTrees()
      const wanted = preferred ?? (typeof window !== 'undefined' ? window.localStorage.getItem(TREE_PREF) : null)
      const chosen = trees.find(tree => tree.id === wanted) ?? trees[0]
      const snapshot = chosen ? await getTree(chosen.id) : null
      setStatus({ state: 'ready', trees, snapshot })
    } catch (error) {
      setStatus({ state: 'error', message: error instanceof Error ? error.message : 'Could not load your trees.' })
    }
  }, [])

  useEffect(() => { void load() }, [load])

  const snapshot = status.state === 'ready' ? status.snapshot : null

  const selectTree = useCallback((id: string) => {
    window.localStorage.setItem(TREE_PREF, id)
    setStatus({ state: 'loading' })
    void load(id)
  }, [load])

  const act = useCallback(async (body: Record<string, unknown>) => {
    setBusy(true)
    setNotice(null)
    setInfo(null)
    try {
      const result = await postAction<{ snapshot?: TreeSnapshot; tree?: Tree; personId?: string; warnings?: string[]; message?: string | null; jobs?: JobSummary }>(body)
      const notes = [result.message, ...(result.warnings ?? []).map(warning => `Check this link: ${warning}.`)].filter(Boolean)
      if (notes.length) setInfo(notes.join(' '))
      if (result.tree) {
        window.localStorage.setItem(TREE_PREF, result.tree.id)
        await load(result.tree.id)
      } else if (body.action === 'delete-tree') {
        window.localStorage.removeItem(TREE_PREF)
        await load(null)
      } else if (result.snapshot) {
        const next = result.snapshot
        setStatus(current => current.state === 'ready' ? { ...current, snapshot: next, trees: current.trees.map(tree => tree.id === next.tree.id ? next.tree : tree) } : current)
      } else if (result.jobs) {
        const jobs = result.jobs
        setStatus(current => current.state === 'ready' && current.snapshot ? { ...current, snapshot: { ...current.snapshot, jobs } } : current)
      }
      return result
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Something went wrong.')
      return null
    } finally {
      setBusy(false)
    }
  }, [load])

  const refresh = useCallback(async () => {
    if (!snapshot) return
    try {
      const next = await getTree(snapshot.tree.id)
      setStatus(current => current.state === 'ready' ? { ...current, snapshot: next } : current)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not refresh the tree.')
    }
  }, [snapshot])

  const treeId = snapshot?.tree.id ?? null
  const pending = snapshot ? snapshot.jobs.queued + snapshot.jobs.running + (snapshot.jobs.waiting ?? 0) : 0
  const active = pending > 0
  const peopleRef = useRef(0)
  peopleRef.current = snapshot?.persons.length ?? 0

  useEffect(() => {
    if (!treeId || !active) return
    let stopped = false
    let timer: number | undefined
    let lastRefresh = Date.now()
    const reloadTree = async () => {
      lastRefresh = Date.now()
      const next = await getTree(treeId)
      if (!stopped) setStatus(current => current.state === 'ready' && current.snapshot?.tree.id === treeId ? { ...current, snapshot: next } : current)
    }
    const step = async () => {
      if (stopped) return
      if (document.visibilityState !== 'visible') { timer = window.setTimeout(step, 5000); return }
      try {
        const result = await postAction<RunResult>({ action: 'run-research', treeId })
        if (stopped) return
        const since = Date.now() - lastRefresh
        if (result.nextAt == null || (result.people !== peopleRef.current && since > 3000) || since > 20_000) await reloadTree()
        else setStatus(current => current.state === 'ready' && current.snapshot?.tree.id === treeId ? { ...current, snapshot: { ...current.snapshot, jobs: result.jobs, bridge: result.bridge ?? current.snapshot.bridge } } : current)
        if (stopped || result.nextAt == null) return
        timer = window.setTimeout(step, result.ran > 0 ? 250 : Math.min(60_000, Math.max(1000, result.nextAt - result.now)))
      } catch {
        if (!stopped) timer = window.setTimeout(step, 30_000)
      }
    }
    timer = window.setTimeout(step, 200)
    return () => { stopped = true; window.clearTimeout(timer) }
  }, [treeId, active])

  const personById = useMemo(() => new Map<string, Person>((snapshot?.persons ?? []).map(person => [person.id, person])), [snapshot])

  return { status, snapshot, busy, notice, setNotice, info, setInfo, selectTree, act, refresh, reload: load, personById }
}

export type TreeApi = ReturnType<typeof useTree>
