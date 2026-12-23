import { useCallback, useState } from 'react'
import { z } from 'zod'

const schema = z.object({
  pins: z.array(z.string().max(60)).max(40).catch(['save', 'format-painter', 'autosum', 'sort-asc', 'filter', 'paste-values']),
  keys: z.record(z.string().max(60), z.string().max(40)).catch({}),
  zoom: z.number().min(40).max(250).catch(100),
  dark: z.boolean().catch(false),
  focus: z.boolean().catch(false),
  entry: z.enum(['careful', 'text']).catch('careful'),
  dates: z.enum(['mdy', 'dmy']).catch('mdy'),
  enter: z.enum(['down', 'right', 'stay']).catch('down'),
  sheetList: z.enum(['tabs', 'side']).catch('tabs'),
})

export type Preferences = z.infer<typeof schema>
const storageKey = 'excel-workbench-preferences'

function read(): Preferences {
  try { return schema.parse(JSON.parse(localStorage.getItem(storageKey) ?? '{}')) } catch { return schema.parse({}) }
}

/** How the workbench itself is set up (pinned buttons, shortcuts, zoom, dark sheet). Kept in this browser as a convenience; it holds nothing from any workbook. */
export function usePreferences() {
  const [prefs, setState] = useState(read)
  const setPrefs = useCallback((patch: Partial<Preferences>) => {
    setState(current => {
      const next = { ...current, ...patch }
      try { localStorage.setItem(storageKey, JSON.stringify(next)) } catch { return next }
      return next
    })
  }, [])
  return { prefs, setPrefs }
}
