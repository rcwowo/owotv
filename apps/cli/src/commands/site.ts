import {
  siteSettingKeys,
  siteSettingsPatch,
  type SiteSettings,
  type SiteSettingsPatch,
} from '@owotv/shared'
import { spawnSync } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { apiClient } from '../config'
import { askYesNo, output, readStdin, type Output } from '../output'
import {
  changedKeys,
  copyUploadedImages,
  defaultSiteSettings,
  exportSource,
  findField,
  formatValue,
  getPath,
  localImageFiles,
  parseFieldValue,
  patchPath,
  sectionLabel,
  settingsIssues,
  siteFields,
  unknownKeys,
  uploadLocalImages,
  withLocalImagesStubbed,
} from '../site'
import { runGroup, type CommandGroup } from './types'

function printSite(out: Output, site: SiteSettings) {
  const width = Math.max(...siteFields.map((f) => f.path.length)) + 2
  for (const field of siteFields) {
    out.log(
      `${field.path.padEnd(width)}${formatValue(getPath(site, field.path))}`,
    )
  }
  out.log('')
  out.log(`footer.links (${site.footer.links.length})`)
  for (const link of site.footer.links)
    out.log(`  ${link.label} → ${link.href}`)
  out.log('')
  out.log(`home (${site.home.length} sections, top to bottom)`)
  site.home.forEach((s, i) => out.log(`  ${i + 1}. ${sectionLabel(s)}`))
  out.log('')
  out.log(`faq (${site.faq.length})`)
  for (const entry of site.faq) out.log(`  ${entry.question}`)
}

/** What `export` writes: the settings, with a schema for editor completion. */
function toFile(site: SiteSettingsPatch, baseUrl: string) {
  return (
    JSON.stringify(
      { $schema: `${baseUrl}/api/site/schema.json`, ...site },
      null,
      2,
    ) + '\n'
  )
}

function parseFile(text: string, name: string): unknown {
  try {
    return JSON.parse(text)
  } catch (err) {
    throw new Error(`${name} is not valid JSON: ${(err as Error).message}`)
  }
}

const keyList = [
  ...siteFields.map((f) => f.path),
  ...siteSettingKeys.filter((k) => !siteFields.some((f) => f.path === k)),
]

const commands: CommandGroup = {
  show: {
    summary: 'Show the site settings',
    usage: 'owotv site show [--json]',
    async run(argv) {
      const { values } = parseArgs({
        args: argv,
        options: { json: { type: 'boolean', default: false } },
      })
      const out = output(values.json)
      const site = await (await apiClient()).getSite()
      out.result(site, () => printSite({ ...out, log: console.log }, site))
      return 0
    },
  },
  set: {
    summary: 'Change one setting (admin token)',
    usage: `owotv site set <key> <value> [--json]

Keys:
${siteFields.map((f) => `  ${f.path.padEnd(18)} ${f.help}`).join('\n')}

Images take a URL, a path on the site, or a local file to upload.
Use "none" to clear an image. Use \`owotv site edit\` for the footer
links, home page sections and FAQ.`,
    async run(argv) {
      const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: { json: { type: 'boolean', default: false } },
      })
      const out = output(values.json)
      const [path, value] = positionals
      if (!path || value === undefined) {
        throw new Error('Pass a key and a value. See `owotv site set --help`.')
      }
      const field = findField(path)
      if (!field) {
        throw new Error(
          `"${path}" can't be set on its own. Use one of: ${siteFields.map((f) => f.path).join(', ')}, or \`owotv site edit\`.`,
        )
      }
      const client = await apiClient({ auth: true })
      const parsed = await parseFieldValue(client, field, value)
      const site = await client.getSite()
      const updated = await client.updateSite(patchPath(site, path, parsed))
      out.result(updated, () =>
        out.log(`${field.label}: ${formatValue(getPath(updated, path))}`),
      )
      return 0
    },
  },
  reset: {
    summary: 'Put a setting back to its default (admin token)',
    usage: `owotv site reset <key> [--json]

Keys: ${keyList.join(', ')}`,
    async run(argv) {
      const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: { json: { type: 'boolean', default: false } },
      })
      const out = output(values.json)
      const path = positionals[0]
      if (!path || !keyList.includes(path)) {
        throw new Error(`Pass one of: ${keyList.join(', ')}`)
      }
      const client = await apiClient({ auth: true })
      const top = path.split('.')[0] as keyof SiteSettings
      const updated =
        top === path
          ? await client.resetSite(top)
          : await client.updateSite(
              patchPath(
                await client.getSite(),
                path,
                getPath(defaultSiteSettings, path),
              ),
            )
      out.result(updated, () =>
        out.log(
          findField(path)
            ? `Reset ${path} to ${formatValue(getPath(updated, path))}.`
            : `Reset ${path} to the default.`,
        ),
      )
      return 0
    },
  },
  edit: {
    summary: 'Edit every setting as JSON in $EDITOR (admin token)',
    usage: `owotv site edit

Opens the settings in $VISUAL or $EDITOR. Local image files you put in
logo.image, favicon or socialImage are uploaded when you save.

Text in footer.tagline, faq answers and text sections can use
[links](https://…), **bold**, and blank lines between paragraphs.
{name} and {year} are filled in everywhere text is shown.`,
    async run(argv) {
      parseArgs({ args: argv, options: {} })
      if (!process.stdin.isTTY) {
        throw new Error(
          '`site edit` needs a terminal. Use `site import` instead.',
        )
      }
      const client = await apiClient({ auth: true })
      const site = await client.getSite()
      const editor =
        process.env.VISUAL ||
        process.env.EDITOR ||
        (process.platform === 'win32' ? 'notepad' : 'vi')
      const dir = await mkdtemp(join(tmpdir(), 'owotv-'))
      const file = join(dir, 'site.json')
      let keepDraft = false
      // Every local image seen while editing. One that has gone by a later
      // save is an error, not a path saved as if it were on the site.
      const seenLocal = new Set<string>()
      try {
        await writeFile(file, toFile(site, client.baseUrl))
        for (;;) {
          const result =
            process.platform === 'win32'
              ? spawnSync(`${editor} "${file}"`, {
                  shell: true,
                  stdio: 'inherit',
                })
              : spawnSync('sh', ['-c', `${editor} "$1"`, 'sh', file], {
                  stdio: 'inherit',
                })
          if (result.status !== 0) {
            keepDraft = true
            const reason = result.error
              ? `could not run: ${result.error.message}`
              : result.status === null
                ? `was stopped by ${result.signal}`
                : `exited with code ${result.status}`
            throw new Error(
              `${editor} ${reason}. Nothing was saved; the settings are in ${file}.`,
            )
          }
          let issues: string[]
          let edited: SiteSettings | undefined
          try {
            const raw = parseFile(await readFile(file, 'utf8'), 'The file')
            if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
              throw new Error('The settings must be a JSON object.')
            }
            // Recorded before anything else can fail, so a later pass still
            // knows these were local files.
            for (const f of await localImageFiles(raw as SiteSettingsPatch))
              seenLocal.add(f)
            const unknown = unknownKeys(raw)
            if (unknown.length) {
              throw new Error(`Not a setting: ${unknown.join(', ')}`)
            }
            // Checked with local images stubbed out, so nothing is uploaded
            // from an edit that doesn't save.
            const local = await withLocalImagesStubbed(raw as SiteSettingsPatch)
            issues = settingsIssues(local.site)
            if (!issues.length) {
              const withUploads = await uploadLocalImages(
                client,
                raw as SiteSettingsPatch,
                (from, to) => console.error(`Uploaded ${from} → ${to}`),
                [...seenLocal],
              )
              edited = siteSettingsPatch.parse(withUploads) as SiteSettings
            }
          } catch (err) {
            issues = [(err as Error).message]
          }
          if (edited) {
            const keys = changedKeys(site, edited)
            if (!keys.length) {
              console.error('No changes.')
              return 0
            }
            const patch = Object.fromEntries(keys.map((k) => [k, edited[k]]))
            try {
              await client.updateSite(patch)
            } catch (err) {
              keepDraft = true
              throw new Error(
                `${(err as Error).message}\nYour edits are still in ${file}.`,
              )
            }
            console.error(`Saved ${keys.join(', ')}.`)
            return 0
          }
          console.error('The settings have problems:')
          for (const issue of issues) console.error(`  ${issue}`)
          if (!(await askYesNo('Edit again?'))) {
            keepDraft = true
            console.error(`Nothing was saved. Your edits are still in ${file}.`)
            return 1
          }
        }
      } finally {
        if (!keepDraft) await rm(dir, { recursive: true, force: true })
      }
    },
  },
  export: {
    summary: 'Write the settings as JSON',
    usage: `owotv site export [file]

Writes to stdout without a file. Pair with \`owotv site import\` to back
up settings or copy them to another instance.`,
    async run(argv) {
      const { positionals } = parseArgs({ args: argv, allowPositionals: true })
      const client = await apiClient()
      const text = toFile(await client.getSite(), client.baseUrl)
      if (positionals[0] && positionals[0] !== '-') {
        await writeFile(positionals[0], text)
        console.error(`Wrote ${positionals[0]}.`)
      } else process.stdout.write(text)
      return 0
    },
  },
  import: {
    summary: 'Load settings from a JSON file (admin token)',
    usage: `owotv site import <file | -> [--merge] [--yes] [--json]

Replaces every setting with the file's. Keys missing from the file go back
to their default, unless you pass --merge to leave them as they are.
Local image files named in the file are uploaded once you confirm, and
images uploaded to the site a file was exported from are copied over.
--yes confirms both resetting settings and uploading local files.`,
    async run(argv) {
      const { values, positionals } = parseArgs({
        args: argv,
        allowPositionals: true,
        options: {
          merge: { type: 'boolean', default: false },
          yes: { type: 'boolean', default: false },
          json: { type: 'boolean', default: false },
        },
      })
      const out = output(values.json)
      const source = positionals[0]
      if (!source) throw new Error('Pass a file, or - to read stdin.')
      const text =
        source === '-' ? await readStdin() : await readFile(source, 'utf8')
      const raw = parseFile(text, source === '-' ? 'stdin' : source)
      // Questions are read from stdin, so not when the file came from there.
      const canAsk = process.stdin.isTTY && source !== '-'
      if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
        throw new Error('The settings must be a JSON object.')
      }
      const unknown = unknownKeys(raw)
      if (unknown.length) {
        throw new Error(
          `Not a setting: ${unknown.join(', ')}. Nothing was imported.`,
        )
      }
      // Checked with local image files stubbed out, so nothing is uploaded
      // until the file is known to be good and the import is confirmed.
      const local = await withLocalImagesStubbed(raw as SiteSettingsPatch)
      const partial = siteSettingsPatch.safeParse(local.site)
      if (!partial.success) {
        throw new Error(
          `The settings have problems:\n${partial.error.issues
            .map((i) => `  ${i.path.join('.') || '(file)'}: ${i.message}`)
            .join('\n')}`,
        )
      }
      const client = await apiClient({ auth: true })
      const current = await client.getSite()
      const given = Object.keys(partial.data)
      const resetting = values.merge
        ? []
        : siteSettingKeys.filter(
            (k) =>
              !given.includes(k) &&
              JSON.stringify(current[k]) !==
                JSON.stringify(defaultSiteSettings[k]),
          )
      // A file from someone else could name any image on this computer, and
      // uploads are public, so they're shown and confirmed first.
      const uploads = local.files.join(', ')
      if (!values.yes && !canAsk && (resetting.length || local.files.length)) {
        // Everything --yes would agree to, so nothing is agreed to unseen.
        const effects = [
          resetting.length &&
            `resets ${resetting.join(', ')} to the default (--merge keeps them)`,
          local.files.length &&
            `uploads ${uploads} to the site, where anyone can see it`,
        ].filter(Boolean)
        throw new Error(
          `This ${effects.join(' and ')}. Pass --yes to go ahead.`,
        )
      }
      if (resetting.length && !values.yes) {
        // Asked on stderr even with --json, so it names the keys itself.
        const question = `Not in the file, so going back to the default: ${resetting.join(', ')}. Continue?`
        if (!(await askYesNo(question))) throw new Error('Cancelled.')
      }
      if (local.files.length && !values.yes) {
        const question = `Upload ${uploads} to the site, where anyone can see it. Continue?`
        if (!(await askYesNo(question))) throw new Error('Cancelled.')
      }
      // Images from the exporting site are copied first, so files uploaded
      // here aren't looked for there.
      const settings = siteSettingsPatch.parse(
        await uploadLocalImages(
          client,
          await copyUploadedImages(
            client,
            raw as SiteSettingsPatch,
            exportSource(raw),
            (url) => out.log(`Copied ${url}`),
          ),
          (from, to) => out.log(`Uploaded ${from} → ${to}`),
          local.files,
        ),
      )
      const updated = values.merge
        ? await client.updateSite(settings)
        : await client.replaceSite(settings)
      out.result(updated, () => out.log('Imported the site settings.'))
      return 0
    },
  },
}

export const site = {
  summary: 'Customize the site’s name, logo, home page and more',
  usage: 'owotv site <show|set|reset|edit|export|import>',
  run: (argv: string[]) => runGroup(commands, 'site', argv),
}
