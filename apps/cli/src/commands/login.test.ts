/// <reference types="bun" />
import { afterAll, afterEach, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const root = await mkdtemp(join(tmpdir(), 'owotv-login-test-'))
process.env.XDG_CONFIG_HOME = root
const { login } = await import('./login')

afterEach(() => {
  delete process.env.OWOTV_INSTANCE
})

afterAll(() => rm(root, { recursive: true, force: true }))

test('--instance and a different --name conflict before any request', async () => {
  process.env.OWOTV_INSTANCE = 'work'
  await expect(
    login.run(['--url', 'https://a.example', '--name', 'home']),
  ).rejects.toThrow(/different instances/)
})

test('an empty --name is an error', async () => {
  await expect(
    login.run(['--url', 'https://a.example', '--name', ' ']),
  ).rejects.toThrow('--name can’t be empty.')
})

test('__proto__ cannot be used as the instance name', async () => {
  process.env.OWOTV_INSTANCE = '__proto__'
  await expect(login.run(['--url', 'https://a.example'])).rejects.toThrow(
    /can’t be used/,
  )
})
