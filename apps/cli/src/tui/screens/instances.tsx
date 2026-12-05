import { ApiClient } from '@owotv/core'
import { useState } from 'react'
import { chatCacheDir } from '../../chat-source'
import {
  configPath,
  instanceNameFor,
  loadConfigFile,
  normalizeUrl,
  resolveConfig,
  updateConfigFile,
  type ConfigFile,
} from '../../config'
import { errorMessage } from '../../output'
import {
  Confirm,
  ErrorText,
  Form,
  Loading,
  Popup,
  SelectList,
  Text,
  type ListItem,
} from '../components'
import { useApp, useKeys } from '../context'
import { useAsync } from '../hooks'

/** Resolves the config after a change made in the TUI. */
function resolveFromTui(file: ConfigFile) {
  // A --instance flag only picks the instance the TUI starts on.
  delete process.env.OWOTV_INSTANCE
  return resolveConfig(file)
}

const hostOf = (url: string) => URL.parse(url)?.host ?? url

type Mode =
  | { name: 'list' }
  | { name: 'form'; edit?: string }
  | { name: 'delete'; instance: string }

/** Switches, adds, edits and removes saved instances, over the tabs. */
export function InstancesPopup({ onClose }: { onClose: () => void }) {
  const { config, connect } = useApp()
  const [revision, setRevision] = useState(0)
  const file = useAsync(() => loadConfigFile(), [revision])
  const [mode, setMode] = useState<Mode>(
    config.url ? { name: 'list' } : { name: 'form' },
  )
  const [error, setError] = useState<string>()
  const reload = () => setRevision((n) => n + 1)

  useKeys(
    (input, key) => {
      if (key.escape || input === 'i') onClose()
    },
    { isActive: mode.name === 'list' },
  )

  const use = async (name: string) => {
    if (name === config.instance) return onClose()
    try {
      const next = await updateConfigFile((f) => {
        f.current = name
      })
      connect(resolveFromTui(next))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  const remove = async (name: string) => {
    setMode({ name: 'list' })
    try {
      const next = await updateConfigFile((f) => {
        delete f.instances[name]
        if (!f.current) f.current = Object.keys(f.instances)[0]
      })
      reload()
      if (name === config.instance) connect(resolveFromTui(next))
    } catch (err) {
      setError(errorMessage(err))
    }
  }

  if (mode.name === 'form' && file.data) {
    return (
      <InstanceForm
        file={file.data}
        edit={mode.edit}
        onSaved={(next, name) => {
          reload()
          // New instances become current; edits to the current one reconnect.
          if (next.current === name) connect(resolveFromTui(next))
          else setMode({ name: 'list' })
        }}
        onCancel={() => (config.url ? setMode({ name: 'list' }) : onClose())}
      />
    )
  }

  const instances = Object.entries(file.data?.instances ?? {})
  const items: ListItem<string | null>[] = [
    ...instances.map(([name, i]) => ({
      key: name,
      label: `${name === config.instance ? '● ' : '  '}${name}`,
      detail: [hostOf(i.url) !== name && hostOf(i.url), !i.token && 'read-only']
        .filter(Boolean)
        .join(' · '),
      value: name,
    })),
    { key: '+', label: '+ Add an instance', value: null },
  ]

  return (
    <Popup
      title="Instances"
      hints={
        mode.name === 'delete'
          ? ''
          : '↑↓ move · enter switch · e edit · d delete · esc close'
      }
    >
      {config.envOverride ? (
        <box marginBottom={1}>
          <Text fg="yellow">
            OWOTV_URL or OWOTV_TOKEN is set, so it overrides the instance you
            pick here.
          </Text>
        </box>
      ) : null}
      {file.error ? <ErrorText>{file.error}</ErrorText> : null}
      {file.loading && !file.data ? <Loading /> : null}

      {file.data ? (
        <SelectList
          items={items}
          height={10}
          isActive={mode.name === 'list'}
          initialIndex={Math.max(
            0,
            instances.findIndex(([name]) => name === config.instance),
          )}
          onSelect={({ value }) =>
            value ? void use(value) : setMode({ name: 'form' })
          }
          onKey={(input, { value }) => {
            if (!value) return
            setError(undefined)
            if (input === 'e') setMode({ name: 'form', edit: value })
            else if (input === 'd') setMode({ name: 'delete', instance: value })
          }}
        />
      ) : null}

      {mode.name === 'delete' ? (
        <box marginTop={1}>
          <Confirm
            message={`Forget "${mode.instance}" and its token?`}
            onYes={() => void remove(mode.instance)}
            onNo={() => setMode({ name: 'list' })}
          />
        </box>
      ) : null}
      {error ? <ErrorText>{error}</ErrorText> : null}

      <box marginTop={1}>
        <Text dim truncate>
          Config: {configPath}
        </Text>
        <Text dim truncate>
          Chat cache: {chatCacheDir}
        </Text>
      </box>
    </Popup>
  )
}

function InstanceForm({
  file,
  edit,
  onSaved,
  onCancel,
}: {
  file: ConfigFile
  edit?: string
  onSaved: (next: ConfigFile, name: string) => void
  onCancel: () => void
}) {
  const existing = edit ? file.instances[edit] : undefined
  const [values, setValues] = useState<Record<string, string>>({
    name: edit ?? '',
    url: existing?.url ?? '',
    token: existing?.token ?? '',
  })
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})

  const save = async () => {
    setState({ busy: true })
    try {
      const url = values.url?.trim()
      if (!url) throw new Error('Enter the site URL.')
      const baseUrl = normalizeUrl(url)
      const name = values.name?.trim() || instanceNameFor(baseUrl)
      if (name !== edit && file.instances[name]) {
        throw new Error(`An instance called "${name}" already exists.`)
      }
      const token = values.token?.trim() || undefined
      const client = new ApiClient(baseUrl, token)
      if (token) await client.whoami()
      else await client.listChannels()

      const next = await updateConfigFile((f) => {
        if (edit && edit !== name) delete f.instances[edit]
        f.instances[name] = { url: client.baseUrl, token }
        if (!edit || f.current === edit || !f.current) f.current = name
      })
      onSaved(next, name)
    } catch (err) {
      setState({ error: errorMessage(err) })
    }
  }

  return (
    <Popup
      title={edit ? `Edit ${edit}` : 'Add an instance'}
      hints="↑↓/tab move · enter next/save · esc back"
    >
      <Form
        fields={[
          {
            key: 'name',
            label: 'Name',
            placeholder: 'defaults to the site’s host',
          },
          {
            key: 'url',
            label: 'Site URL',
            placeholder: 'https://owo.example.com',
          },
          {
            key: 'token',
            label: 'API token',
            placeholder: 'owotv_… (blank for read-only)',
            mask: true,
          },
        ]}
        values={values}
        isActive={!state.busy}
        onChange={setValues}
        onSubmit={() => void save()}
        onCancel={onCancel}
      />
      <box marginTop={1}>
        {state.busy ? <Loading label="Checking connection" /> : null}
        {state.error ? <ErrorText>{state.error}</ErrorText> : null}
        <Text dim>Create tokens with `owotv token create --remote`.</Text>
      </box>
    </Popup>
  )
}
