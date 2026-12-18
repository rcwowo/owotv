import { takeInstanceFlag, wantsJson } from './args'
import { channel } from './commands/channel'
import { chat } from './commands/chat'
import { instance } from './commands/instance'
import { login, whoami } from './commands/login'
import { episode, season, show } from './commands/show'
import { site } from './commands/site'
import { token } from './commands/token'
import { vod } from './commands/vod'
import { errorMessage } from './output'

const commands = {
  login,
  whoami,
  instance,
  vod,
  chat,
  channel,
  show,
  season,
  episode,
  token,
  site,
}

const usage = `owotv <command>

${Object.entries(commands)
  .map(([name, c]) => `  ${name.padEnd(10)} ${c.summary}`)
  .join('\n')}

Run \`owotv\` with no command (or \`owotv tui\`) for the interactive TUI.
Run \`owotv <command> --help\` for details.
Add \`--instance <name>\` to any command to use a saved instance other than the current one.
It takes priority over OWOTV_URL, OWOTV_TOKEN and OWOTV_INSTANCE.`

function fail(message: string, json: boolean): never {
  if (json) console.log(JSON.stringify({ error: message }))
  else console.error(`error: ${message}`)
  process.exit(1)
}

const rawArgs = process.argv.slice(2)
let args: string[] = []
try {
  args = takeInstanceFlag(rawArgs)
} catch (err) {
  fail(errorMessage(err), wantsJson(rawArgs))
}
const [name, ...rest] = args
const command = name ? commands[name as keyof typeof commands] : undefined

const interactive = Boolean(process.stdin.isTTY && process.stdout.isTTY)

if (name === 'tui' || (!name && interactive)) {
  try {
    if (!interactive) throw new Error('The TUI needs an interactive terminal.')
    const { runTui } = await import('./tui')
    process.exit(await runTui())
  } catch (err) {
    console.error(`error: ${errorMessage(err)}`)
    process.exit(1)
  }
}

if (!command) {
  console.log(usage)
  process.exit(name && name !== '--help' && name !== '-h' ? 1 : 0)
}

try {
  process.exit(await command.run(rest))
} catch (err) {
  fail(errorMessage(err), wantsJson(rest))
}
