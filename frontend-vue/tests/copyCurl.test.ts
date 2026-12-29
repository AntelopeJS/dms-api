import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  type App,
  createRenderer,
  defineComponent,
  ref,
  ssrContextKey,
} from 'vue'
import RequestDetail from '../app/components/blocks/RequestDetail.vue'
import RouteHeader from '../app/components/blocks/RouteHeader.vue'
import { settle, testerBench } from './helpers/tester'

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

interface CopyBlockState {
  copyCurl?: () => Promise<void> | undefined
}

type CopyBlockResult =
  ReturnType<NonNullable<typeof RouteHeader.setup>> | CopyBlockState

interface CopyBlock<P> {
  setup?: (
    props: P,
    ctx: {
      expose: () => void
      attrs: Record<string, never>
      slots: Record<string, never>
      emit: () => void
    },
  ) => CopyBlockResult
}

const apps: App[] = []

function setupCopyCurl<P>(block: CopyBlock<P>, props: P) {
  const states: CopyBlockResult[] = []
  const app = createApp(
    defineComponent({
      setup() {
        states.push(
          block.setup?.(props, {
            expose: () => {},
            attrs: {},
            slots: {},
            emit: () => {},
          }),
        )
        return () => null
      },
    }),
  )
  app.provide(ssrContextKey, { modules: new Set<string>() })
  app.mount({})
  apps.push(app)
  const [state] = states
  const fn =
    state !== undefined && 'copyCurl' in state ? state.copyCurl : undefined
  if (!fn) throw new Error('block setup did not expose copyCurl')
  return () => Promise.resolve(fn())
}

function stubClipboard() {
  const writeText = vi.fn<() => Promise<void>>(async () => {})
  vi.stubGlobal('navigator', { clipboard: { writeText } })
  return writeText
}

afterEach(() => {
  apps.splice(0).forEach((app) => app.unmount())
  vi.unstubAllGlobals()
})

describe('useTesterActions copyCurl', () => {
  it('copies cURL and toasts success or failure', async () => {
    const bench = testerBench()
    try {
      const writeText = stubClipboard()
      const { tester } = bench.mount()

      await tester.copyCurl()
      expect(writeText).toHaveBeenCalledWith(tester.curl())
      expect(bench.toastAdd).toHaveBeenLastCalledWith({
        title: 'api.request.curl_copied',
        color: 'success',
        icon: 'i-ph-check',
      })

      writeText.mockRejectedValueOnce(new Error('denied'))
      await tester.copyCurl()
      expect(bench.toastAdd).toHaveBeenLastCalledWith({
        title: 'api.request.copy_failed',
        color: 'warning',
      })
    } finally {
      bench.unmountAll()
    }
  })
})

describe('RouteHeader copyCurl', () => {
  it('copies cURL and toasts success or failure', async () => {
    const toastAdd = vi.fn()
    const writeText = stubClipboard()
    vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
    vi.stubGlobal('useDateFormat', () => ref(() => new Intl.DateTimeFormat()))
    vi.stubGlobal('useToast', () => ({ add: toastAdd }))
    vi.stubGlobal('useDmsRoute', () => ({
      path: '/modules/api/routes',
      query: {},
    }))
    vi.stubGlobal('usePageRecordLabel', () => ({ setLabel: vi.fn() }))
    vi.stubGlobal('useHead', vi.fn())
    vi.stubGlobal('useApiOrigin', () => ref('https://api.example'))
    vi.stubGlobal('useApiPeriod', () => ref({ preset: 'last-24h' }))
    vi.stubGlobal('usePageLiveRefresh', vi.fn())
    vi.stubGlobal('useRouteDetail', () => ({
      data: ref({
        ref: 'POST /api/orders',
        method: 'POST',
        path: '/api/orders',
        folder: 'orders',
        controller: 'OrdersController',
        handler: 'create',
        state: 'healthy',
        healthWindowMinutes: 60,
        own: true,
        module: null,
        firstCallAt: null,
        inScope: true,
        auth: { status: 'unknown', guards: [] },
        contract: { exampleBody: null, examplePath: {}, queryParams: [] },
      }),
      pending: ref(false),
      missing: ref(false),
      selection: { ref: ref('POST /api/orders'), select: vi.fn() },
      refresh: vi.fn(),
      error: ref(null),
    }))

    const copyCurl = setupCopyCurl(RouteHeader, {
      fetchUrl: '/routes',
      queryKey: 'route',
      settingsUrl: '/modules/api/settings',
      tabKey: 'tab',
      statisticsTab: 'statistics',
      testerTab: 'tester',
      realtimeTopic: undefined,
    })
    await settle()

    await copyCurl()
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('https://api.example/api/orders'),
    )
    expect(toastAdd).toHaveBeenLastCalledWith({
      title: 'api.request.curl_copied',
      color: 'success',
      icon: 'i-ph-check',
    })

    writeText.mockRejectedValueOnce(new Error('denied'))
    await copyCurl()
    expect(toastAdd).toHaveBeenLastCalledWith({
      title: 'api.request.copy_failed',
      color: 'warning',
    })
  })
})

describe('RequestDetail copyCurl', () => {
  it('copies cURL and toasts success or failure', async () => {
    const toastAdd = vi.fn()
    const writeText = stubClipboard()
    vi.stubGlobal('useI18n', () => ({ t: (key: string) => key }))
    vi.stubGlobal('useRegionalFormat', () => ({
      formatLocale: ref('en'),
      formatNumber: (value: number) => String(value),
      formatRelativeTime: () => 'just now',
    }))
    vi.stubGlobal('useDateFormat', () => ref(() => new Intl.DateTimeFormat()))
    vi.stubGlobal('useToast', () => ({ add: toastAdd }))
    vi.stubGlobal('useDmsRouter', () => ({
      currentRoute: ref({ path: '/modules/api/logs', query: {} }),
    }))
    vi.stubGlobal('useApiOrigin', () => ref('https://api.example'))
    vi.stubGlobal('useApiData', () => ({
      data: ref({
        _id: '507f1f77bcf86cd799439011',
        method: 'GET',
        path: '/api/orders',
        rawPath: '/api/orders',
        route: 'GET /api/orders',
        routeRegistered: true,
        statusCode: 200,
        responseTimeMs: 42,
        slowThresholdMs: 500,
        timestamp: '2026-10-10T12:00:00Z',
        source: null,
        apiOrigin: 'https://api.example',
        query: {},
        pathParams: {},
        requestHeaders: {},
        responseHeaders: {},
        requestBody: null,
        requestBodyTruncated: false,
        requestBodyOmitted: 'empty',
        requestBodySize: 0,
        responseBody: '{}',
        responseBodyTruncated: false,
        responseBodyOmitted: null,
        responseBodySize: 2,
        links: {},
      }),
      placeholder: ref(false),
      pending: ref(false),
      error: ref(null),
      status: ref('success'),
      refresh: vi.fn(),
      execute: vi.fn(),
    }))

    const copyCurl = setupCopyCurl(RequestDetail, {
      rowData: { _id: '507f1f77bcf86cd799439011' },
      detailUrl: '/logs',
    })
    await settle()

    await copyCurl()
    expect(writeText).toHaveBeenCalledWith(
      expect.stringContaining('https://api.example/api/orders'),
    )
    expect(toastAdd).toHaveBeenLastCalledWith({
      title: 'api.request.curl_copied',
      color: 'success',
      icon: 'i-ph-check',
    })

    writeText.mockRejectedValueOnce(new Error('denied'))
    await copyCurl()
    expect(toastAdd).toHaveBeenLastCalledWith({
      title: 'api.request.copy_failed',
      color: 'warning',
    })
  })
})
