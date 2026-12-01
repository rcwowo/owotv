import { loadSearchCorpus } from '@/lib/search/corpus'
import type { SearchDoc } from '@/lib/search/engine'
import type { APIRoute } from 'astro'

/** What the header search box downloads for instant suggestions. */
export interface SearchIndexPayload {
  multiChannel: boolean
  docs: SearchDoc[]
}

export const GET: APIRoute = async () => {
  const { docs, multiChannel } = await loadSearchCorpus()
  // Drop fields the dropdown never reads to keep the download small.
  const slim = docs.map(({ duration: _duration, ...doc }) => doc)
  const payload: SearchIndexPayload = { multiChannel, docs: slim }
  return new Response(JSON.stringify(payload), {
    headers: {
      'Content-Type': 'application/json',
      // The edge copy is purged whenever content changes (see middleware);
      // browsers revalidate so new VODs show up without a hard refresh.
      'Cache-Control': 'public, max-age=0, must-revalidate',
    },
  })
}
