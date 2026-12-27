import type { Component } from 'vue'
import { afterEach, expect, it, vi } from 'vitest'
import {
  regionalDateTimeFormat,
  regionalFormatLocale,
  setRegionalPreferencesSource,
} from '#dms-core/app/utils/regional'

afterEach(() => {
  vi.unstubAllGlobals()
})

/** Loads the module entry with the DMS's auto-imported helpers it calls on load. */
async function loadModule() {
  vi.stubGlobal('defineDmsPlugin', <T>(setup: T) => setup)
  vi.stubGlobal('defineDmsMiddleware', <T>(handler: T) => handler)
  const [
    { default: frontendModule },
    { default: displays },
    { default: testerSession },
    { default: defaultRoute },
  ] = await Promise.all([
    import('../dms.frontend'),
    import('../app/plugins/displays'),
    import('../app/plugins/testerSession'),
    import('../app/middleware/defaultRoute'),
  ])
  return { frontendModule, displays, testerSession, defaultRoute }
}

it('registers the blocks the backend pages name, and nothing else', async () => {
  const { frontendModule, displays, testerSession, defaultRoute } =
    await loadModule()
  const registerComponent = vi.fn<(name: string, block: Component) => void>()
  const registerPlugin = vi.fn()
  const registerMiddleware = vi.fn()
  await frontendModule.setup({
    options: { public: {} },
    registerComponent,
    registerAppWrapper: vi.fn(),
    registerPage: vi.fn(),
    registerDynamicPage: vi.fn(),
    registerLayout: vi.fn(),
    registerErrorPage: vi.fn(),
    registerPlugin,
    registerMiddleware,
    registerAccessRedirect: vi.fn(),
    provide: vi.fn(),
    use: vi.fn(),
  })
  expect(frontendModule.componentPrefix).toBe('DmsApi')
  const names = registerComponent.mock.calls.map(([name]) => name)
  expect(names).toEqual(
    expect.arrayContaining([
      'LiveTraffic',
      'LogsEmptyState',
      'LogsFilters',
      'RequestDetail',
      'RouteTree',
      'RouteHeader',
      'RouteDocumentation',
      'RouteTester',
      'ScopeChip',
      'SplitLayout',
    ]),
  )
  expect(names).not.toContain('ApiMethodBadge')
  expect(new Set(names).size).toBe(names.length)
  expect(registerPlugin.mock.calls).toEqual([
    [displays, { clientOnly: false }],
    [testerSession, { clientOnly: true }],
  ])
  expect(registerMiddleware).toHaveBeenCalledTimes(1)
  expect(registerMiddleware).toHaveBeenCalledWith(
    'dms-api-default-route',
    defaultRoute,
    { global: true },
  )
})

interface CellType {
  id: string
  formatter: {
    default: (value: string, locale: string) => { children: string }
  }
}

it('writes the time of a cell for the user being rendered, not for the first one', async () => {
  const types: CellType[] = []
  vi.stubGlobal('useDataTypes', () => ({
    registerDataType: (type: CellType) => types.push(type),
  }))
  vi.stubGlobal('regionalFormatLocale', regionalFormatLocale)
  vi.stubGlobal('regionalDateTimeFormat', regionalDateTimeFormat)
  let timeZone = 'Asia/Tokyo'
  setRegionalPreferencesSource(() => ({ timeZone }))
  vi.stubGlobal('defineDmsPlugin', (setup: () => void) => setup())
  vi.resetModules()
  await import('../app/plugins/displays')
  const cell = () =>
    types
      .find((type) => type.id === 'api:time')
      ?.formatter.default('2026-10-10T12:00:00Z', 'en').children
  expect(cell()).toContain('21:00:00')
  timeZone = 'America/New_York'
  expect(cell()).toContain('08:00:00')
})
