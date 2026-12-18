import { CONTENT_CACHE_TAG } from '@/lib/cache'
import { defineMiddleware } from 'astro:middleware'

export const onRequest = defineMiddleware(async (context, next) => {
  const isPage = !context.url.pathname.startsWith('/api/')
  if (isPage) {
    context.cache.set({ maxAge: 300, swr: 86400, tags: [CONTENT_CACHE_TAG] })
  }
  const response = await next()
  if (isPage && response.status >= 500) context.cache.set(false)
  return response
})
