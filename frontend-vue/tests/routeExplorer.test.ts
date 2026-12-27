import { describe, expect, it } from 'vitest'
import {
  bySeverity,
  defaultRouteLocation,
  type ExplorerRoute,
  groupRoutes,
  initialRoute,
  listedFolders,
  listedMessages,
  listLayout,
  needsAttention,
  optionId,
  ROW_REM,
  type RouteState,
  stepFrom,
  walkedRoutes,
  windowParts,
} from '../app/utils/routeExplorer'

function route(
  method: string,
  path: string,
  folder: string,
  state: RouteState = 'healthy',
  requests = 10,
): ExplorerRoute {
  return { ref: `${method} ${path}`, method, path, folder, state, requests }
}

const ROUTES = [
  route('GET', '/api/orders', '/api/orders'),
  route('POST', '/api/orders', '/api/orders', 'failing', 40),
  route('GET', '/api/orders/:id', '/api/orders', 'client-errors', 90),
  route('POST', '/auth/2fa/verify', '/auth/2fa', 'slow', 5),
  route('POST', '/auth/login', '/auth/login', 'idle', 0),
  route('GET', '/auth/me', '/auth/me', 'recovered', 3),
  route('GET', '/health', '/health'),
]

describe('route list', () => {
  it('folds a folder of a single route into its first segment', () => {
    const folders = listedFolders(ROUTES)
    expect(folders.get('POST /auth/2fa/verify')).toBe('/auth')
    expect(folders.get('POST /auth/login')).toBe('/auth')
    expect(folders.get('GET /api/orders/:id')).toBe('/api/orders')
    expect(folders.get('GET /health')).toBe('/health')
  })

  it('places the rows under their headers, a folded folder as its header alone', () => {
    const sections = groupRoutes(ROUTES, listedFolders(ROUTES))
    const header = 1.75
    const gap = 0.25
    expect(listLayout(sections, new Set())).toEqual({
      offsets: [
        header,
        2 * header + 3 * ROW_REM + gap,
        3 * header + 6 * ROW_REM + 2 * gap,
      ],
      height: 3 * header + 7 * ROW_REM + 3 * gap,
    })
    expect(listLayout(sections, new Set(['/api/orders'])).offsets[1]).toBe(
      2 * header + gap,
    )
    expect(listLayout([{ path: null, routes: ROUTES }], new Set())).toEqual({
      offsets: [0],
      height: 7 * ROW_REM + gap,
    })
  })

  it('groups by listed folder, folders and routes by path', () => {
    const groups = groupRoutes(ROUTES, listedFolders(ROUTES))
    expect(groups.map((group) => group.path)).toEqual([
      '/api/orders',
      '/auth',
      '/health',
    ])
    expect(groups[1]?.routes.map((entry) => entry.ref)).toEqual([
      'POST /auth/2fa/verify',
      'POST /auth/login',
      'GET /auth/me',
    ])
    expect(groups[0]?.worst).toBe('failing')
    expect(groups[1]?.worst).toBe('slow')
    expect(groups[2]?.worst).toBe('healthy')
  })

  it('keeps a route in its folder whatever the filter', () => {
    const folders = listedFolders(ROUTES)
    const groups = groupRoutes(
      ROUTES.filter((entry) => entry.ref === 'POST /auth/login'),
      folders,
    )
    expect(groups.map((group) => group.path)).toEqual(['/auth'])
  })

  it('lists the routes the Overview says need attention', () => {
    expect(ROUTES.filter(needsAttention).map((entry) => entry.state)).toEqual([
      'failing',
      'client-errors',
      'slow',
      'recovered',
    ])
  })

  it('sorts worst first, then by traffic', () => {
    const sorted = bySeverity([
      route('GET', '/a', '/a', 'slow', 1),
      route('GET', '/b', '/b', 'failing', 2),
      route('GET', '/c', '/c', 'failing', 50),
      route('GET', '/d', '/d', 'client-errors', 9),
      route('GET', '/e', '/e', 'recovered', 9),
      route('GET', '/f', '/f', 'idle', 0),
    ])
    expect(sorted.map((entry) => entry.path)).toEqual([
      '/c',
      '/b',
      '/a',
      '/d',
      '/e',
      '/f',
    ])
  })
})

describe('keyboard', () => {
  const items = ROUTES.slice(0, 3)

  it('steps from the route last asked for', () => {
    expect(stepFrom(items, 'GET /api/orders', 1)?.ref).toBe('POST /api/orders')
    expect(stepFrom(items, 'POST /api/orders', 1)?.ref).toBe(
      'GET /api/orders/:id',
    )
  })

  it('stops at both ends', () => {
    expect(stepFrom(items, 'GET /api/orders/:id', 1)?.ref).toBe(
      'GET /api/orders/:id',
    )
    expect(stepFrom(items, 'GET /api/orders', -1)?.ref).toBe('GET /api/orders')
    expect(stepFrom(items, 'POST /api/orders', -items.length)?.ref).toBe(
      'GET /api/orders',
    )
  })

  it('enters the list from either end when nothing listed is active', () => {
    expect(stepFrom(items, null, 1)?.ref).toBe('GET /api/orders')
    expect(stepFrom(items, 'GET /elsewhere', -1)?.ref).toBe(
      'GET /api/orders/:id',
    )
    expect(stepFrom([], null, 1)).toBeUndefined()
  })

  it('stops on a closed folder, so that it can be opened again', () => {
    const folders = groupRoutes(ROUTES, listedFolders(ROUTES))
    const walk = (closed: string[], current: string | null) =>
      walkedRoutes(folders, new Set(closed), current).map(({ ref }) => ref)
    const auth = ['POST /auth/2fa/verify', 'POST /auth/login', 'GET /auth/me']
    const orders = walk([], null).slice(0, 3)
    expect(walk([], null)).toEqual([...orders, ...auth, 'GET /health'])
    expect(walk(['/auth'], 'GET /auth/me')).toEqual([
      ...orders,
      'GET /auth/me',
      'GET /health',
    ])
    expect(walk(['/auth'], 'GET /health')).toEqual([
      ...orders,
      auth[0],
      'GET /health',
    ])
  })

  it('names options with ids an aria reference can hold', () => {
    expect(optionId(12)).toBe('api-route-option-12')
  })
})

describe('opening the page', () => {
  it('reopens the last route looked at while it is listed', () => {
    expect(initialRoute(ROUTES, 'GET /health')?.ref).toBe('GET /health')
  })

  it('falls back to the route needing a look first', () => {
    expect(initialRoute(ROUTES, 'GET /gone')?.ref).toBe('POST /api/orders')
    expect(initialRoute(ROUTES, null)?.ref).toBe('POST /api/orders')
  })

  describe('a visit naming no route', () => {
    const PAGE = '/modules/api/routes'

    it('lands on the route the list would open, the query kept', () => {
      expect(
        defaultRouteLocation(
          { path: PAGE, query: { tab: 'tester' } },
          ROUTES,
          null,
        ),
      ).toEqual({
        path: PAGE,
        query: { tab: 'tester', route: 'POST /api/orders' },
      })
    })

    it('lands on the last route opened while it is listed', () => {
      expect(
        defaultRouteLocation({ path: PAGE, query: {} }, ROUTES, 'GET /health')
          ?.query.route,
      ).toBe('GET /health')
      expect(
        defaultRouteLocation({ path: PAGE, query: {} }, ROUTES, 'GET /gone')
          ?.query.route,
      ).toBe('POST /api/orders')
    })

    it('leaves a visit naming a route, or a list without any, as it is', () => {
      expect(
        defaultRouteLocation(
          { path: PAGE, query: { route: 'GET /api/orders' } },
          ROUTES,
          null,
        ),
      ).toBeUndefined()
      expect(
        defaultRouteLocation({ path: PAGE, query: {} }, [], 'GET /health'),
      ).toBeUndefined()
    })
  })
})

describe('periods', () => {
  it('writes a health window in its largest whole unit', () => {
    expect(windowParts(15)).toEqual({ unit: 'min', amount: 15 })
    expect(windowParts(90)).toEqual({ unit: 'min', amount: 90 })
    expect(windowParts(60)).toEqual({ unit: 'h', amount: 1 })
    expect(windowParts(1440)).toEqual({ unit: 'h', amount: 24 })
    expect(windowParts(10080)).toEqual({ unit: 'd', amount: 7 })
  })
})

describe('listedMessages', () => {
  it('lists each message with its own count and counts the ones left out', () => {
    const messages = [
      { message: 'Order 10311 not found', count: 97 },
      { message: 'Order 10312 not found', count: 80 },
      { message: 'Order 10313 not found', count: 41 },
    ]
    expect(listedMessages({ messages, messageCount: 12 }, 2)).toEqual({
      messages: messages.slice(0, 2),
      more: 10,
    })
    expect(listedMessages({ messages, messageCount: 3 }, 5)).toEqual({
      messages,
      more: 0,
    })
  })
})
