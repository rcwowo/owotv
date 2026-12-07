import { parseRichText, type RichInline } from '@/lib/rich-text'
import { cn } from '@/lib/utils'
import { Fragment } from 'react'

interface RichTextProps {
  text: string
  className?: string
  linkClassName?: string
  /** One run of text with line breaks, for use inside other text. */
  inline?: boolean
}

function Inline({
  part,
  linkClassName,
}: {
  part: RichInline
  linkClassName?: string
}) {
  if (part.type === 'bold') return <strong>{part.text}</strong>
  if (part.type === 'link') {
    return (
      <a
        href={part.href}
        className={cn('underline-offset-4 hover:underline', linkClassName)}
        {...(part.external
          ? { target: '_blank', rel: 'noopener noreferrer' }
          : {})}
      >
        {part.text}
      </a>
    )
  }
  return <>{part.text}</>
}

function Lines({
  lines,
  linkClassName,
}: {
  lines: RichInline[][]
  linkClassName?: string
}) {
  return lines.map((line, i) => (
    <Fragment key={i}>
      {i > 0 && <br />}
      {line.map((part, j) => (
        <Inline key={j} part={part} linkClassName={linkClassName} />
      ))}
    </Fragment>
  ))
}

/** Renders text from the site settings. See `parseRichText`. */
export default function RichText({
  text,
  className,
  linkClassName,
  inline,
}: RichTextProps) {
  const paragraphs = parseRichText(text)
  if (inline) {
    return (
      <span className={className}>
        <Lines lines={paragraphs.flat()} linkClassName={linkClassName} />
      </span>
    )
  }
  return (
    <div className={cn('space-y-3', className)}>
      {paragraphs.map((lines, i) => (
        <p key={i}>
          <Lines lines={lines} linkClassName={linkClassName} />
        </p>
      ))}
    </div>
  )
}
