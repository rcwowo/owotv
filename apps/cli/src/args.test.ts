/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import { takeInstanceFlag, wantsJson } from './args'

const env = (extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv => ({
  OWOTV_URL: 'https://shell.example',
  OWOTV_TOKEN: 'shell-token',
  ...extra,
})

describe('takeInstanceFlag', () => {
  test('removes the flag and lets it win over OWOTV_URL and OWOTV_TOKEN', () => {
    const e = env({ OWOTV_INSTANCE: 'old' })
    expect(takeInstanceFlag(['vod', '--instance', 'work', 'list'], e)).toEqual([
      'vod',
      'list',
    ])
    expect(e.OWOTV_INSTANCE).toBe('work')
    expect(e.OWOTV_URL).toBeUndefined()
    expect(e.OWOTV_TOKEN).toBeUndefined()
  })

  test('accepts --instance=name', () => {
    const e = env()
    expect(takeInstanceFlag(['--instance=work', 'whoami'], e)).toEqual([
      'whoami',
    ])
    expect(e.OWOTV_INSTANCE).toBe('work')
    expect(e.OWOTV_URL).toBeUndefined()
  })

  test('leaves the environment alone without the flag', () => {
    const e = env({ OWOTV_INSTANCE: 'env' })
    takeInstanceFlag(['whoami'], e)
    expect(e).toEqual(env({ OWOTV_INSTANCE: 'env' }))
  })

  test.each([
    [['--instance', '']],
    [['--instance=']],
    [['--instance', '  ']],
    [['--instance']],
    [['--instance', '--json']],
  ])('%j is an error', (args) => {
    const e = env()
    expect(() => takeInstanceFlag(args, e)).toThrow('--instance needs a name')
    expect(e.OWOTV_URL).toBe('https://shell.example')
  })

  test('stops scanning at --', () => {
    const e = env()
    expect(
      takeInstanceFlag(['vod', 'edit', '--', '--instance', 'x'], e),
    ).toEqual(['vod', 'edit', '--', '--instance', 'x'])
    expect(e.OWOTV_INSTANCE).toBeUndefined()
    expect(e.OWOTV_URL).toBe('https://shell.example')
  })
})

describe('wantsJson', () => {
  test('ignores --json after --', () => {
    expect(wantsJson(['a', '--json'])).toBe(true)
    expect(wantsJson(['a', '--', '--json'])).toBe(false)
  })
})
