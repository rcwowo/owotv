import { ApiClient } from '@owotv/core'
import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'

/** One owoTV site and the token used for it. */
export interface Instance {
  url: string
  token?: string
}

/** What's saved in config.json. */
export interface ConfigFile {
  current?: string
  instances: Record<string, Instance>
}

/** The connection in use, after env overrides. */
export interface CliConfig {
  url?: string
  token?: string
  /** Name of the saved instance in use */
  instance?: string
  /** OWOTV_URL or OWOTV_TOKEN is set, so switching instances has no effect */
  envOverride?: boolean
}

export const configPath = join(
  process.env.XDG_CONFIG_HOME || join(homedir(), '.config'),
  'owotv',
  'config.json',
)

/** A default instance name for a URL: its host, like `owo.example.com`. */
export function instanceNameFor(url: string) {
  return URL.parse(url)?.host || url
}

export function normalizeUrl(url: string) {
  const trimmed = url.trim()
  if (!/^https?:\/\/[^/]/.test(trimmed)) {
    throw new Error('The URL must start with http:// or https://')
  }
  return new ApiClient(trimmed).baseUrl
}

export function hasInstance(file: ConfigFile, name: string | undefined) {
  return name !== undefined && Object.hasOwn(file.instances, name)
}

export function assertInstanceName(name: string) {
  if (!name.trim()) throw new Error('The instance name can’t be empty.')
  if (name === '__proto__') {
    throw new Error(`"${name}" can’t be used as an instance name.`)
  }
}

function toInstances(entries: Iterable<readonly [string, Instance]>) {
  const instances: Record<string, Instance> = Object.create(null)
  for (const [name, instance] of entries) instances[name] = instance
  return instances
}

export async function loadConfigFile(): Promise<ConfigFile> {
  let text: string
  try {
    text = await readFile(configPath, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      return { instances: toInstances([]) }
    }
    throw err
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    throw new Error(`${configPath} is not valid JSON. Fix or delete it.`)
  }
  const data = (raw ?? {}) as Partial<ConfigFile> & Partial<Instance>
  if (data.instances && typeof data.instances === 'object') {
    return {
      current: data.current,
      instances: toInstances(Object.entries(data.instances)),
    }
  }
  // Before multiple instances, the file was a single { url, token }.
  if (data.url) {
    const name = instanceNameFor(data.url)
    return {
      current: name,
      instances: toInstances([[name, { url: data.url, token: data.token }]]),
    }
  }
  return { instances: toInstances([]) }
}

export async function saveConfigFile(file: ConfigFile) {
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 })
  const tmp = `${configPath}.${process.pid}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, JSON.stringify(file, null, 2) + '\n', {
      mode: 0o600,
      flag: 'wx',
    })
    await chmod(tmp, 0o600)
    await rename(tmp, configPath)
  } catch (err) {
    await rm(tmp, { force: true }).catch(() => {})
    throw err
  }
}

let pendingUpdate: Promise<unknown> = Promise.resolve()

/** Applies a change to the saved config and writes it back. */
export function updateConfigFile(
  change: (file: ConfigFile) => void,
): Promise<ConfigFile> {
  const run = async () => {
    const file = await loadConfigFile()
    change(file)
    if (file.current && !hasInstance(file, file.current)) {
      file.current = undefined
    }
    await saveConfigFile(file)
    return file
  }
  const result = pendingUpdate.then(run, run)
  pendingUpdate = result.catch(() => {})
  return result
}

/** The saved instance in use, or undefined when none is or an env URL replaces it. */
export function activeInstanceName(file: ConfigFile) {
  if (process.env.OWOTV_URL) return undefined
  const wanted = process.env.OWOTV_INSTANCE || file.current
  return hasInstance(file, wanted) ? wanted : undefined
}

function envUrl() {
  const raw = process.env.OWOTV_URL?.trim()
  if (!raw) return undefined
  try {
    return normalizeUrl(raw)
  } catch (err) {
    throw new Error(`OWOTV_URL is not valid: ${(err as Error).message}`)
  }
}

function sameUrl(a: string, b: string) {
  try {
    return normalizeUrl(a) === normalizeUrl(b)
  } catch {
    return a === b
  }
}

/**
 * Resolves the connection to use: OWOTV_INSTANCE (or `--instance`) picks a
 * saved instance, otherwise the current one; OWOTV_URL and OWOTV_TOKEN
 * override both. The saved token is only ever sent to the saved URL, so
 * an OWOTV_URL that points elsewhere takes only OWOTV_TOKEN.
 */
export function resolveConfig(file: ConfigFile): CliConfig {
  const wanted = process.env.OWOTV_INSTANCE || file.current
  if (process.env.OWOTV_INSTANCE && !hasInstance(file, wanted)) {
    throw new Error(
      `No saved instance "${wanted}". Run \`owotv instance list\` to see them.`,
    )
  }
  const saved = hasInstance(file, wanted) ? file.instances[wanted!] : undefined
  const url = envUrl()
  const envToken = process.env.OWOTV_TOKEN || undefined
  const envOverride = Boolean(url || envToken)
  if (url) {
    const sameSite = saved !== undefined && sameUrl(saved.url, url)
    return {
      url,
      token: envToken ?? (sameSite ? saved.token : undefined),
      instance: undefined,
      envOverride,
    }
  }
  return {
    url: saved?.url,
    token: envToken ?? saved?.token,
    instance: saved && wanted,
    envOverride,
  }
}

export async function loadConfig(): Promise<CliConfig> {
  return resolveConfig(await loadConfigFile())
}

export async function apiClient(opts: { auth?: boolean } = {}) {
  const config = await loadConfig()
  if (!config.url) {
    throw new Error('No owoTV URL set. Run `owotv login --url <url>` first.')
  }
  if (opts.auth && !config.token) {
    throw new Error('No API token set. Run `owotv login` first.')
  }
  return new ApiClient(config.url, config.token)
}
