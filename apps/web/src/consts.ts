interface Badge {
  id: string
  version: string
  imageUrl: string
  title: string
}

export type Link = {
  href: string
  label: string
}

/** The header's Browse menu. */
export const BROWSE_LINKS: Link[] = [
  { href: '/vods', label: 'VODs' },
  { href: '/games', label: 'Games' },
  { href: '/shows', label: 'Shows' },
]

export const BADGES: Record<string, Badge> = {
  broadcaster: {
    id: 'broadcaster',
    version: '1',
    imageUrl:
      'https://static-cdn.jtvnw.net/badges/v1/5527c58c-fb7d-422d-b71b-f309dcb85cc1/1',
    title: 'Broadcaster',
  },
  moderator: {
    id: 'moderator',
    version: '1',
    imageUrl:
      'https://static-cdn.jtvnw.net/badges/v1/3267646d-33f0-4b17-b3df-f923a41db1d0/1',
    title: 'Moderator',
  },
  vip: {
    id: 'vip',
    version: '1',
    imageUrl:
      'https://static-cdn.jtvnw.net/badges/v1/b817aba4-fad8-49e2-b88a-7cc744dfa6ec/1',
    title: 'VIP',
  },
}

export type BadgeId = keyof typeof BADGES
