import type { IngestEvent } from '@owotv/core'
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '../output'
import { useCaptureKeys } from './context'

const sameScope = (a: unknown[], b: unknown[]) =>
  a.length === b.length && a.every((v, i) => Object.is(v, b[i]))

/**
 * Runs `fn` whenever `deps` change. While a reload of the same `scope` is in
 * flight the previous data stays; once `scope` changes, data and errors from
 * the old scope are never exposed, not even for the render before the effect.
 */
export function useAsync<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  deps: unknown[],
  scope: unknown[] = [],
) {
  const [state, setState] = useState<{
    data?: T
    error?: string
    loading: boolean
    scope: unknown[]
  }>({ loading: true, scope })
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const ctrl = new AbortController()
    setState((s) => ({
      data: sameScope(s.scope, scope) ? s.data : undefined,
      loading: true,
      scope,
    }))
    fn(ctrl.signal).then(
      (data) =>
        !ctrl.signal.aborted && setState({ data, loading: false, scope }),
      (err) =>
        !ctrl.signal.aborted &&
        setState((s) => ({
          data: sameScope(s.scope, scope) ? s.data : undefined,
          error: errorMessage(err),
          loading: false,
          scope,
        })),
    )
    return () => ctrl.abort()
  }, [...deps, attempt])

  const reload = useCallback(() => setAttempt((n) => n + 1), [])

  if (!sameScope(state.scope, scope)) {
    return { data: undefined, error: undefined, loading: true, reload }
  }
  return {
    data: state.data,
    error: state.error,
    loading: state.loading,
    reload,
  }
}

export interface TaskStep {
  text: string
  kind: 'step' | 'warn'
}

export interface TaskState {
  status: 'idle' | 'running' | 'done' | 'error'
  steps: TaskStep[]
  progress?: { label: string; done: number; total: number; unit?: '%' }
  error?: string
}

export function useTask() {
  const [state, setState] = useState<TaskState>({ status: 'idle', steps: [] })
  const running = useRef<AbortController | null>(null)
  const mounted = useRef(true)

  useCaptureKeys(state.status === 'running')

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      running.current?.abort()
    }
  }, [])

  const onEvent = useCallback((e: IngestEvent) => {
    if (!mounted.current) return
    setState((s) => {
      if (e.type === 'progress') return { ...s, progress: e }
      return {
        ...s,
        progress: undefined,
        steps: [...s.steps, { text: e.message, kind: e.type }],
      }
    })
  }, [])

  const run = useCallback(
    async <T>(
      fn: (
        onEvent: (e: IngestEvent) => void,
        signal: AbortSignal,
      ) => Promise<T>,
    ): Promise<T | undefined> => {
      if (running.current || !mounted.current) return undefined
      const ctrl = new AbortController()
      running.current = ctrl
      setState({ status: 'running', steps: [] })
      try {
        const result = await fn(onEvent, ctrl.signal)
        if (mounted.current) {
          setState((s) => ({ ...s, status: 'done', progress: undefined }))
        }
        return result
      } catch (err) {
        if (mounted.current) {
          setState((s) => ({
            ...s,
            status: 'error',
            progress: undefined,
            error: ctrl.signal.aborted ? 'Cancelled' : errorMessage(err),
          }))
        }
        return undefined
      } finally {
        if (running.current === ctrl) running.current = null
      }
    },
    [onEvent],
  )

  const reset = useCallback(() => {
    if (mounted.current) setState({ status: 'idle', steps: [] })
  }, [])
  const cancel = useCallback(() => running.current?.abort(), [])

  return { ...state, run, reset, cancel }
}

/** Transient status message (e.g. "Saved") that clears itself after `ms`. */
export function useToast(ms = 2000) {
  const [message, setMessage] = useState<string>()
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const show = useCallback(
    (text: string) => {
      if (timer.current) clearTimeout(timer.current)
      setMessage(text)
      timer.current = setTimeout(() => {
        timer.current = null
        setMessage(undefined)
      }, ms)
    },
    [ms],
  )

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  return { message, show }
}
