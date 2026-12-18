import RichText from '@/components/RichText'
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from '@/components/ui/accordion'
import type { FaqEntry } from '@owotv/shared'

interface FaqAccordionProps {
  /** With `{name}` and `{year}` already filled in. */
  items: FaqEntry[]
}

export default function FaqAccordion({ items }: FaqAccordionProps) {
  return (
    <Accordion type="single" collapsible>
      {items.map((item, i) => (
        <AccordionItem
          key={i}
          value={String(i)}
          className={i === items.length - 1 ? 'border-b-0' : undefined}
        >
          <AccordionTrigger>{item.question}</AccordionTrigger>
          <AccordionContent>
            <RichText
              text={item.answer}
              linkClassName="font-medium text-brand hover:text-brand/80"
            />
          </AccordionContent>
        </AccordionItem>
      ))}
    </Accordion>
  )
}
