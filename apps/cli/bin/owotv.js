#!/usr/bin/env -S node --experimental-ffi --disable-warning=ExperimentalWarning
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The TUI's renderer (OpenTUI) loads its native library through node:ffi.
if (!process.execArgv.includes('--experimental-ffi')) {
  const { status, signal } = spawnSync(
    process.execPath,
    [
      '--experimental-ffi',
      '--disable-warning=ExperimentalWarning',
      ...process.execArgv,
      fileURLToPath(import.meta.url),
      ...process.argv.slice(2),
    ],
    { stdio: 'inherit' },
  )
  if (signal) process.kill(process.pid, signal)
  process.exit(status ?? 1)
}

const envFile = fileURLToPath(new URL('../../web/.env', import.meta.url))
if (existsSync(envFile)) process.loadEnvFile(envFile)

const { register } = await import('tsx/esm/api')
register({
  tsconfig: fileURLToPath(new URL('../tsconfig.json', import.meta.url)),
})
await import('../src/index.ts')
