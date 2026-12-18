import type { APIRoute } from 'astro'

export const GET: APIRoute = ({ redirect }) => redirect('/sitemap.xml', 301)
