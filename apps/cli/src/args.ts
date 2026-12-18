/**
 * Pulls `--instance <name>` out of the arguments, wherever it appears before
 * `--`. An explicit flag beats OWOTV_URL and OWOTV_TOKEN, which may come from
 * the shell or the web app's .env, so they are dropped from `env`.
 */
export function takeInstanceFlag(
  args: string[],
  env: NodeJS.ProcessEnv = process.env,
) {
  const rest: string[] = []
  let instance: string | undefined
  const take = (value: string | undefined) => {
    const name = value?.trim()
    if (!name || name.startsWith('-')) {
      throw new Error('--instance needs a name')
    }
    instance = name
  }
  for (let i = 0; i < args.length; i++) {
    const arg = args[i]!
    if (arg === '--') {
      rest.push(...args.slice(i))
      break
    }
    if (arg === '--instance') take(args[++i])
    else if (arg.startsWith('--instance=')) take(arg.slice(11))
    else rest.push(arg)
  }
  if (instance !== undefined) {
    env.OWOTV_INSTANCE = instance
    delete env.OWOTV_URL
    delete env.OWOTV_TOKEN
  }
  return rest
}

export function wantsJson(args: string[]) {
  const end = args.indexOf('--')
  return (end < 0 ? args : args.slice(0, end)).includes('--json')
}
