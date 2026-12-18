/// <reference types="bun" />
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  test,
} from 'bun:test'
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

const root = await mkdtemp(join(tmpdir(), 'owotv-config-test-'))
process.env.XDG_CONFIG_HOME = root
const config = await import('./config')

const envKeys = ['OWOTV_URL', 'OWOTV_TOKEN', 'OWOTV_INSTANCE'] as const
const saved = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]))

function file(
  instances: Record<string, { url: string; token?: string }>,
  current?: string,
) {
  return { current, instances: Object.assign(Object.create(null), instances) }
}

beforeAll(() => {
  for (const k of envKeys) delete process.env[k]
})

afterEach(async () => {
  for (const k of envKeys) delete process.env[k]
  await rm(dirname(config.configPath), { recursive: true, force: true })
})

afterAll(async () => {
  for (const k of envKeys) {
    if (saved[k] === undefined) delete process.env[k]
    else process.env[k] = saved[k]
  }
  await rm(root, { recursive: true, force: true })
})

describe('resolveConfig token handling', () => {
  const f = file(
    { home: { url: 'https://owo.example', token: 'saved' } },
    'home',
  )

  test('uses the saved connection without overrides', () => {
    expect(config.resolveConfig(f)).toMatchObject({
      url: 'https://owo.example',
      token: 'saved',
      instance: 'home',
    })
  })

  test('never sends the saved token to a different host', () => {
    process.env.OWOTV_URL = 'https://other.example'
    expect(config.resolveConfig(f).token).toBeUndefined()
    process.env.OWOTV_TOKEN = 'env'
    expect(config.resolveConfig(f).token).toBe('env')
  })

  test('a different port or scheme is a different host', () => {
    process.env.OWOTV_URL = 'http://owo.example'
    expect(config.resolveConfig(f).token).toBeUndefined()
    process.env.OWOTV_URL = 'https://owo.example:8443'
    expect(config.resolveConfig(f).token).toBeUndefined()
  })

  test('falls back to the saved token for the same URL, ignoring slashes', () => {
    process.env.OWOTV_URL = ' https://owo.example/// '
    expect(config.resolveConfig(f)).toMatchObject({
      url: 'https://owo.example',
      token: 'saved',
      instance: undefined,
      envOverride: true,
    })
  })

  test('an invalid OWOTV_URL fails clearly', () => {
    process.env.OWOTV_URL = 'owo.example'
    expect(() => config.resolveConfig(f)).toThrow(/OWOTV_URL is not valid/)
  })

  test('OWOTV_TOKEN alone still overrides', () => {
    process.env.OWOTV_TOKEN = 'env'
    expect(config.resolveConfig(f)).toMatchObject({
      url: 'https://owo.example',
      token: 'env',
    })
  })
})

describe('instance names', () => {
  test('inherited property names do not count as instances', () => {
    const f = file({ real: { url: 'https://a.example' } })
    for (const name of ['toString', 'constructor', 'hasOwnProperty']) {
      expect(config.hasInstance(f, name)).toBe(false)
      process.env.OWOTV_INSTANCE = name
      expect(() => config.resolveConfig(f)).toThrow(/No saved instance/)
    }
    expect(config.hasInstance(f, 'real')).toBe(true)
  })

  test('a stale current that only exists on the prototype is ignored', () => {
    const f = file({}, 'constructor')
    expect(config.resolveConfig(f)).toMatchObject({ url: undefined })
    expect(config.activeInstanceName(f)).toBeUndefined()
  })

  test('__proto__ is rejected as a name', () => {
    expect(() => config.assertInstanceName('__proto__')).toThrow()
    expect(() => config.assertInstanceName('  ')).toThrow()
    expect(() => config.assertInstanceName('toString')).not.toThrow()
  })

  test('a __proto__ key in the file stays data and never reaches prototypes', async () => {
    await config.saveConfigFile(file({}))
    await writeFile(
      config.configPath,
      '{"instances":{"__proto__":{"url":"https://evil.example"},"ok":{"url":"https://a.example"}}}',
    )
    const loaded = await config.loadConfigFile()
    expect(Object.getPrototypeOf(loaded.instances)).toBeNull()
    expect(({} as Record<string, unknown>).url).toBeUndefined()
    expect(Object.keys(loaded.instances).sort()).toEqual(['__proto__', 'ok'])
  })

  test('legacy single-instance files load as a named instance', async () => {
    await config.saveConfigFile(file({}))
    await writeFile(
      config.configPath,
      '{"url":"https://owo.example","token":"t"}',
    )
    const loaded = await config.loadConfigFile()
    expect(loaded.current).toBe('owo.example')
    expect(loaded.instances['owo.example']).toEqual({
      url: 'https://owo.example',
      token: 't',
    })
  })
})

describe('saving', () => {
  test('creates the directory as 0700 and the file as 0600', async () => {
    await config.saveConfigFile(file({ a: { url: 'https://a.example' } }, 'a'))
    expect((await stat(dirname(config.configPath))).mode & 0o777).toBe(0o700)
    expect((await stat(config.configPath)).mode & 0o777).toBe(0o600)
    expect(JSON.parse(await readFile(config.configPath, 'utf8')).current).toBe(
      'a',
    )
  })

  test('removes its temp file when the write fails', async () => {
    await config.saveConfigFile(file({}))
    const circular: Record<string, unknown> = {}
    circular.self = circular
    await expect(config.saveConfigFile(circular as never)).rejects.toThrow()
    expect(await readdir(dirname(config.configPath))).toEqual(['config.json'])
  })

  test('removes its temp file when the rename fails', async () => {
    await config.saveConfigFile(file({}))
    await rm(config.configPath)
    await Bun.$`mkdir ${config.configPath}`
    await writeFile(join(config.configPath, 'x'), '')
    await expect(config.saveConfigFile(file({}))).rejects.toThrow()
    expect(await readdir(dirname(config.configPath))).toEqual(['config.json'])
  })

  test('concurrent updates are all kept', async () => {
    await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        config.updateConfigFile((f) => {
          f.instances[`i${i}`] = { url: `https://${i}.example` }
        }),
      ),
    )
    const loaded = await config.loadConfigFile()
    expect(Object.keys(loaded.instances)).toHaveLength(20)
    expect(await readdir(dirname(config.configPath))).toEqual(['config.json'])
  })

  test('a failing update does not block later ones', async () => {
    await expect(
      config.updateConfigFile(() => {
        throw new Error('nope')
      }),
    ).rejects.toThrow('nope')
    await config.updateConfigFile((f) => {
      f.instances.a = { url: 'https://a.example' }
    })
    expect(Object.keys((await config.loadConfigFile()).instances)).toEqual([
      'a',
    ])
  })

  test('update clears a current that no longer exists', async () => {
    const result = await config.updateConfigFile((f) => {
      f.current = 'missing'
    })
    expect(result.current).toBeUndefined()
  })
})
