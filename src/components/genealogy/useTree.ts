import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Person, TreeSnapshot, Tree } from '../../lib/genealogy/types'
import { getTree, getTrees, postAction } from './api'

const TREE_PREF = 'genealogy:tree'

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
      const result = await postAction<{ snapshot?: TreeSnapshot; tree?: Tree; personId?: string; warnings?: string[]; message?: string | null }>(body)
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

  const pending = snapshot ? snapshot.jobs.queued + snapshot.jobs.running : 0
  useEffect(() => {
    if (!pending) return
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, 15_000)
    return () => window.clearInterval(timer)
  }, [pending, refresh])

  const personById = useMemo(() => new Map<string, Person>((snapshot?.persons ?? []).map(person => [person.id, person])), [snapshot])

  return { status, snapshot, busy, notice, setNotice, info, setInfo, selectTree, act, refresh, reload: load, personById }
}

export type TreeApi = ReturnType<typeof useTree>
