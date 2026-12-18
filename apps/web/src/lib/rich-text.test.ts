import { expect, test } from 'bun:test'
import { parseRichText } from './rich-text'

test('splits paragraphs and lines', () => {
  expect(parseRichText('one\ntwo\n\n\nthree')).toEqual([
    [[{ type: 'text', text: 'one' }], [{ type: 'text', text: 'two' }]],
    [[{ type: 'text', text: 'three' }]],
  ])
})

test('parses links and bold', () => {
  expect(
    parseRichText('an [rcw.lol](https://rcw.lol) **cool** project'),
  ).toEqual([
    [
      [
        { type: 'text', text: 'an ' },
        {
          type: 'link',
          text: 'rcw.lol',
          href: 'https://rcw.lol',
          external: true,
        },
        { type: 'text', text: ' ' },
        { type: 'bold', text: 'cool' },
        { type: 'text', text: ' project' },
      ],
    ],
  ])
})

test('site paths are links that stay on the site', () => {
  const link = parseRichText('[feed](/rss.xml)')[0]![0]![0]
  expect(link).toEqual({
    type: 'link',
    text: 'feed',
    href: '/rss.xml',
    external: false,
  })
})

test('unsafe links stay as plain text', () => {
  expect(parseRichText('[x](javascript:alert(1))')).toEqual([
    [[{ type: 'text', text: '[x](javascript:alert(1))' }]],
  ])
})

test('backslash links that leave the site stay as plain text', () => {
  expect(parseRichText('[x](/\\evil.example)')).toEqual([
    [[{ type: 'text', text: '[x](/\\evil.example)' }]],
  ])
})

test('empty text has no paragraphs', () => {
  expect(parseRichText('  \n\n ')).toEqual([])
})
