import type { Component } from 'vue'
import { expect, it, vi } from 'vitest'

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
