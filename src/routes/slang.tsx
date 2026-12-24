import { createFileRoute } from '@tanstack/react-router'
import SlangTranslator from '@/components/admin/SlangTranslator'
import { useStandalonePage } from '@/lib/standalone-page'

export const Route = createFileRoute('/slang')({
  head: () => ({ meta: [{ title: 'Slang translator' }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: SlangPage,
})

function SlangPage() {
  useStandalonePage()
  return <main className="slang-page" aria-label="Slang translator">
    <SlangTranslator/>
  </main>
}
