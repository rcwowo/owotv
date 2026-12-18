import { ApiClient } from '@owotv/core'
import { useRef, useState } from 'react'
import {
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
function resolveFromTui(file: ConfigFile, instance = file.current) {
  // A --instance flag only picks the instance the TUI starts on.
  delete process.env.OWOTV_INSTANCE
  return resolveConfig({ ...file, current: instance })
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
  const pending = useRef(false)

  useKeys(
    (input, key) => {
      if (key.escape || input === 'i') onClose()
    },
    { isActive: mode.name === 'list' },
  )

  const use = async (name: string) => {
    if (pending.current) return
    if (name === config.instance) return onClose()
    pending.current = true
    try {
      const next = await updateConfigFile((f) => {
        f.current = name
      })
      connect(resolveFromTui(next))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      pending.current = false
    }
  }

  const remove = async (name: string) => {
    if (pending.current) return
    pending.current = true
    setMode({ name: 'list' })
    try {
      const next = await updateConfigFile((f) => {
        const wasCurrent = f.current === name
        delete f.instances[name]
        if (wasCurrent || !f.current) f.current = Object.keys(f.instances)[0]
      })
      reload()
      if (name === config.instance) connect(resolveFromTui(next))
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      pending.current = false
    }
  }

  if (mode.name === 'form' && file.data) {
    return (
      <InstanceForm
        file={file.data}
        edit={mode.edit}
        onSaved={(next, name) => {
          reload()
          // A new instance is connected to; so is an edited one that was
          // already connected, under its new name.
          if (mode.edit === undefined || mode.edit === config.instance) {
            connect(resolveFromTui(next, name))
          } else setMode({ name: 'list' })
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
      zIndex={20}
      hints={
        mode.name === 'delete'
          ? 'y remove · esc cancel'
          : 'e edit · d delete · esc close'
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
  const existing =
    edit && Object.hasOwn(file.instances, edit)
      ? file.instances[edit]
      : undefined
  const saving = useRef(false)
  const [values, setValues] = useState<Record<string, string>>({
    name: edit ?? '',
    url: existing?.url ?? '',
    token: existing?.token ?? '',
  })
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({})

  const save = async () => {
    if (saving.current) return
    saving.current = true
    setState({ busy: true })
    try {
      const url = values.url?.trim()
      if (!url) throw new Error('Enter the site URL.')
      const baseUrl = normalizeUrl(url)
      const name = values.name?.trim() || instanceNameFor(baseUrl)
      if (name !== edit && Object.hasOwn(file.instances, name)) {
        throw new Error(`An instance called "${name}" already exists.`)
      }
      const token = values.token?.trim() || undefined
      const client = new ApiClient(baseUrl, token)
      if (token) await client.whoami()
      else await client.listChannels()

      const next = await updateConfigFile((f) => {
        if (edit && edit !== name) delete f.instances[edit]
        f.instances[name] = { url: client.baseUrl, token }
        if (!edit || f.current === edit) f.current = name
      })
      onSaved(next, name)
    } catch (err) {
      setState({ error: errorMessage(err) })
    } finally {
      saving.current = false
    }
  }

  return (
    <Popup
      title={edit ? `Edit ${edit}` : 'Add an instance'}
      zIndex={20}
      hints={state.busy ? undefined : 'tab field · enter next/save · esc back'}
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
      {state.busy ? (
        <box marginTop={1}>
          <Loading label="Checking connection" />
        </box>
      ) : null}
      {state.error ? (
        <box marginTop={1}>
          <ErrorText>{state.error}</ErrorText>
        </box>
      ) : null}
    </Popup>
  )
}
