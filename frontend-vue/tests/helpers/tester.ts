import { vi } from 'vitest'
import {
  type App,
  createRenderer,
  defineComponent,
  nextTick,
  ref,
  shallowRef,
} from 'vue'
import type { TesterContext } from '../../app/components/internal/routeTester/context'
import { useTesterExtras } from '../../app/components/internal/routeTester/useTesterExtras'
import { useTesterFlow } from '../../app/components/internal/routeTester/useTesterFlow'
import { useTesterState } from '../../app/components/internal/routeTester/useTesterState'
import { keepTesterDataOf } from '../../app/utils/testerHistory'

/** A signed source token, as the backend answers it. */
export function sourceToken() {
  return {
    value: 'tester.token',
    expiresAt: new Date(Date.now() + 900_000).toISOString(),
  }
}

/** The proxy's answer to a call the API answered with `body`. */
export function answered(body: string): Response {
  return Response.json({ status: 200, headers: {}, body })
}

/** A route without captured traffic, as the detail read answers it. */
export function routeDetail(method: string, path: string) {
  return {
    ref: `${method} ${path}`,
    method,
    path,
    pathParams: path
      .split('/')
      .filter((segment) => segment.startsWith(':'))
      .map((segment) => segment.slice(1)),
    auth: { status: 'unknown' },
    contract: { exampleBody: null, examplePath: {}, queryParams: [] },
    captured: false,
  }
}

/** An in-memory `Storage` stub backed by `store`. */
export function memoryStorage(store = new Map<string, string>()) {
  return {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
    get length() {
      return store.size
    },
    key: (index: number) => [...store.keys()][index] ?? null,
  }
}

const element = () => ({})
const { createApp } = createRenderer<object, object>({
  createElement: element,
  createText: element,
  createComment: element,
  setText: () => {},
  setElementText: () => {},
  insert: () => {},
  remove: () => {},
  parentNode: () => null,
  nextSibling: () => null,
  patchProp: () => {},
})

/** Lets the promises and the watchers under way settle. */
export async function settle(): Promise<void> {
  for (let turn = 0; turn < 20; turn++) await Promise.resolve()
  await nextTick()
}

/**
 * The Tester's composables, mounted as `RouteTester` sets them up, over a DMS
 * whose proxy answers when the test says so. `vi.unstubAllGlobals()` and
 * `unmountAll()` undo it.
 */
export function testerBench() {
  const route = shallowRef<ReturnType<typeof routeDetail> | null>(
    routeDetail('POST', '/api/orders'),
  )
  const sent: unknown[] = []
  const answers: Array<(response: Response) => void> = []
  const askToken = vi.fn(async () => sourceToken())
  const presentError = vi.fn()
  const toastAdd = vi.fn()
  const apps: App[] = []

  vi.stubGlobal('window', {
    localStorage: memoryStorage(),
    sessionStorage: memoryStorage(),
    location: { origin: 'https://dms.example' },
  })
  keepTesterDataOf('user-1')
  vi.stubGlobal(
    'fetch',
    (_url: string, init: { body: string; signal: AbortSignal }) =>
      new Promise<Response>((resolve, reject) => {
        sent.push(JSON.parse(init.body))
        answers.push(resolve)
        init.signal.addEventListener('abort', () =>
          reject(new DOMException('aborted', 'AbortError')),
        )
      }),
  )
  vi.stubGlobal('useApiErrorPresenter', () => ({ presentError }))
  vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
  vi.stubGlobal('useRegionalFormat', () => ({ formatLocale: ref('en') }))
  vi.stubGlobal('useDateFormat', () => ref(null))
  vi.stubGlobal('useToast', () => ({ add: toastAdd }))
  vi.stubGlobal('useConfirm', () => ({ confirm: async () => true }))
  vi.stubGlobal('useDmsUserSession', () => ({ loggedIn: ref(true) }))
  vi.stubGlobal('useDmsRoute', () => ({ query: {} }))
  vi.stubGlobal('useDmsRouter', () => ({ replace: vi.fn() }))
  vi.stubGlobal('useAuthFetch', () => ({ $authFetch: askToken }))
  vi.stubGlobal('useRouteDetail', () => ({
    data: route,
    pending: ref(false),
    selection: {},
  }))
  vi.stubGlobal('useApiOrigin', () => ref('https://api.example'))
  vi.stubGlobal('useApiData', () => ({
    data: ref(null),
    error: ref(null),
    execute: async () => {},
  }))
  vi.stubGlobal('usePageLive', () => ({ hold: vi.fn(), release: vi.fn() }))

  function mount() {
    const mounted: TesterContext[] = []
    const app = createApp(
      defineComponent({
        setup() {
          const state = useTesterState({ fetchUrl: '/r', queryKey: 'route' })
          const flow = useTesterFlow(state)
          const extras = useTesterExtras({ ...state, ...flow })
          mounted.push({ ...state, ...flow, ...extras })
          return () => null
        },
      }),
    )
    app.mount({})
    apps.push(app)
    const [tester] = mounted
    if (!tester) throw new Error('the Tester was not set up')
    return { tester, unmount: () => app.unmount() }
  }

  async function answer(index: number, response: Response) {
    answers[index]?.(response)
    await settle()
  }

  return {
    route,
    sent,
    askToken,
    presentError,
    toastAdd,
    mount,
    answer,
    unmountAll: () => apps.splice(0).forEach((app) => app.unmount()),
  }
}
