import { useEffect, useMemo, useState } from 'react'
import { prepareRewrite, translator, type Style } from '../../lib/slang'
import { alternatives } from '../../lib/slang-variants'

type Batch = {
  key: string
  options: string[]
  index: number
  failed: boolean
  fetching: boolean
}

export function useSlang(style: Style, strength: number, text: string, live: boolean) {
  const [seed] = useState(() => Math.floor(Math.random() * 3))
  const [batch, setBatch] = useState<Batch>()
  const [round, setRound] = useState(0)
  const key = JSON.stringify([style.name, strength, text, live])
  const current = batch?.key === key ? batch : undefined
  const { masked, restore } = useMemo(() => prepareRewrite(text), [text])
  const enabled = strength > 0 && /\p{L}/u.test(masked)
  const useAI = live && enabled && masked.length <= 2400
  const local = useMemo(() => {
    if (!enabled) return [text]
    const first = strength === 4 && style.name === 'Ghetto' ? seed : 0
    const choices = Array.from({ length: 12 }, (_, i) => translator(style, strength, (first + i) % 12)(text))
    return [...new Set(choices)].filter(value => value !== text)
  }, [enabled, style, strength, text, seed])
  const pending = useAI && (!current || current.fetching)
  const options = current?.options.length ? current.options : local
  const index = current?.index ?? 0
  const result = options[index] ?? text

  useEffect(() => {
    if (!useAI) return
    const previous = current?.fetching ? current.options : undefined
    const controller = new AbortController()
    const avoid = previous?.slice(-4).map(value => prepareRewrite(value).masked) ?? []
    const fail = () => setBatch({ key, failed: true, options: previous ?? [], index: previous?.length ? previous.length - 1 : 0, fetching: false })
    const timeout = window.setTimeout(() => {
      controller.abort()
      fail()
    }, 22000)
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch('/api/slang', {
          method: 'POST', signal: controller.signal,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ style: style.name, strength, text: masked, avoid }),
        })
        if (!response.ok) throw new Error()
        const data = await response.json() as { options: string[] }
        const fresh = alternatives(masked, data.options, avoid)
          .map(restore).filter((value): value is string => value !== null && !previous?.includes(value))
        if (!fresh.length) throw new Error()
        if (!controller.signal.aborted) {
          const retained = previous?.slice(-16) ?? []
          setBatch({ key, options: [...retained, ...fresh], index: retained.length, fetching: false, failed: false })
        }
      } catch {
        if (!controller.signal.aborted) fail()
      } finally {
        window.clearTimeout(timeout)
      }
    }, previous ? 0 : 750)
    return () => {
      window.clearTimeout(timer)
      window.clearTimeout(timeout)
      controller.abort()
    }
  }, [key, useAI, masked, restore, style, strength, round])

  function change(direction: number) {
    const next = index + direction
    if (useAI && (next >= options.length || current?.failed && !current.options.length && direction > 0)) {
      setBatch({ key, options: current?.options ?? [], index, fetching: true, failed: false })
      setRound(n => n + 1)
      return
    }
    setBatch({ key, options: current?.options ?? [], index: (next + options.length) % options.length, fetching: false, failed: false })
  }

  return {
    result, pending, index, change,
    canChange: enabled && !pending && (useAI || options.length > 1),
    failed: current?.failed || (live && enabled && !useAI),
    ai: Boolean(current?.options.length),
  }
}
