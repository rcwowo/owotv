import { linkHref } from '@owotv/shared'

export type RichInline =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'link'; text: string; href: string; external: boolean }

/** A paragraph, as its lines. */
export type RichParagraph = RichInline[][]

const INLINE = /\[([^\]\n]+)\]\(([^)\s]+)\)|\*\*([^*\n]+)\*\*/g

function parseLine(line: string): RichInline[] {
  const out: RichInline[] = []
  const text = (t: string) => {
    if (!t) return
    const last = out.at(-1)
    if (last?.type === 'text') last.text += t
    else out.push({ type: 'text', text: t })
  }
  let at = 0
  for (const m of line.matchAll(INLINE)) {
    text(line.slice(at, m.index))
    at = m.index + m[0].length
    const [whole, label, href, bold] = m
    if (bold !== undefined) out.push({ type: 'bold', text: bold })
    else if (linkHref.safeParse(href).success) {
      out.push({
        type: 'link',
        text: label!,
        href: href!,
        external: /^https?:/i.test(href!),
      })
    } else text(whole)
  }
  text(line.slice(at))
  return out
}

/**
 * Splits settings text into paragraphs (blank lines) and lines, with
 * `[label](url)` links and `**bold**`. Everything else is plain text.
 */
export function parseRichText(text: string): RichParagraph[] {
  return text
    .replace(/\r\n?/g, '\n')
    .trim()
    .split(/\n\s*\n/)
    .filter((p) => p.trim())
    .map((p) => p.split('\n').map((line) => parseLine(line.trim())))
}
