import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useTesterCommit } from '../app/components/internal/routeTester/useTesterCommit'
import { useTesterFields } from '../app/components/internal/routeTester/useTesterFields'
import type { JsonValue } from '../app/utils/guards'
import {
  type DraftRequest,
  exampleRequest,
  followOtherTabs,
  hasConfirmedWrite,
  type HistoryEntry,
  historyEntry,
  keepTesterDataOf,
  lastSuccessfulPathValues,
  loadCommonHeaders,
  loadDraft,
  loadHistory,
  lostSecrets,
  patchResult,
  rememberConfirmedWrite,
  sameRequest,
  saveCommonHeaders,
  saveDraft,
  saveHistory,
  secretNames,
} from '../app/utils/testerHistory'
import type { TesterResult } from '../app/utils/testerRequest'

function memoryStorage(store: Map<string, string>) {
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

const OWNER_KEY = 'dmsApi.tester.user'
const local = new Map<string, string>()
const session = new Map<string, string>()
vi.stubGlobal('window', {
  localStorage: memoryStorage(local),
  sessionStorage: memoryStorage(session),
})

function request(overrides: Partial<DraftRequest> = {}): DraftRequest {
  return {
    bodyMode: 'json',
    body: '{}',
    form: [],
    headers: [
      { name: 'Authorization', value: 'Bearer secret' },
      { name: 'content-type', value: 'application/json' },
    ],
    query: [],
    pathValues: {},
    useSession: true,
    ...overrides,
  }
}

function result(overrides: Partial<TesterResult> = {}): TesterResult {
  return {
    status: 201,
    durationMs: 12,
    headers: {},
    body: 'x'.repeat(10_000),
    auth: 'manual',
    at: 1,
    ...overrides,
  }
}

function entry(at: number): HistoryEntry {
  return {
    at,
    method: 'POST',
    path: '/api/orders',
    request: request(),
    result: result({ at }),
  }
}

describe('tester history', () => {
  beforeEach(() => {
    local.clear()
    session.clear()
  })

  it('keeps 25 calls per route, without credentials, cutting bodies but not their size', () => {
    saveHistory(
      'POST /api/orders',
      Array.from({ length: 30 }, (_, index) => entry(index)),
    )
    const saved = loadHistory('POST /api/orders')
    expect(saved).toHaveLength(25)
    expect(saved[0].request.headers).toEqual([
      { name: 'content-type', value: 'application/json' },
    ])
    expect(saved[0].result.body.length).toBe(4096)
    expect(saved[0].result.bodySize).toBe(10_000)
    expect(saved[0].result.bodyTruncated).toBe(true)
  })

  it('ignores what it cannot read', () => {
    local.set('dmsApi.tester.history.GET /x', '{not json')
    expect(loadHistory('GET /x')).toEqual([])
    local.set(
      'dmsApi.tester.history.GET /y',
      JSON.stringify([{ at: 1, path: '/y', query: {}, result: {} }]),
    )
    expect(loadHistory('GET /y')).toEqual([])
  })

  it('says which credentials an entry left out', () => {
    const made = historyEntry('POST', '/api/orders', request(), result())
    expect(made.request.headers).toEqual([
      { name: 'content-type', value: 'application/json' },
    ])
    expect(made.secretsRemoved).toEqual(['Authorization'])
  })

  it('finds the path values of the last successful call', () => {
    const calls: HistoryEntry[] = [
      {
        ...entry(3),
        request: request({ pathValues: { id: 'TS-404' } }),
        result: result({ status: 404 }),
      },
      {
        ...entry(2),
        request: request({ pathValues: { id: '10477' } }),
        result: result({ status: 200 }),
      },
    ]
    expect(lastSuccessfulPathValues(calls, ['id'])).toEqual({ id: '10477' })
    expect(lastSuccessfulPathValues(calls, ['other'])).toEqual({})
    expect(lastSuccessfulPathValues(calls, [])).toEqual({})
  })

  it('keeps what the module captured with the call it belongs to', () => {
    const calls = [
      { ...entry(2), result: result({ at: 2, requestId: 'a' }) },
      { ...entry(1), result: result({ at: 1, requestId: 'b' }) },
    ]
    const captured = {
      id: 'log-a',
      status: 500,
      responseTimeMs: 9,
      slow: false,
    }
    const patched = patchResult(calls, 'a', { captured })
    expect(patched[0].result.captured).toEqual(captured)
    expect(patched[1]).toBe(calls[1])
  })

  it('says which credentials a restored call no longer holds', () => {
    expect(
      secretNames({ Authorization: 'x', accept: '*/*', Cookie: 'c' }),
    ).toEqual(['Authorization', 'Cookie'])
    const sent = ['Authorization', 'authorization', 'X-Api-Key']
    expect(lostSecrets(sent, [])).toEqual(['Authorization', 'X-Api-Key'])
    expect(
      lostSecrets(sent, [
        { name: 'AUTHORIZATION', value: 'Bearer x' },
        { name: 'x-api-key', value: '' },
      ]),
    ).toEqual(['X-Api-Key'])
  })
})

describe('the credentials of a stored call', () => {
  beforeEach(() => {
    local.clear()
    session.clear()
  })

  it('masks them wherever the call holds one, and leaves the rest as sent', () => {
    const secret = 's3cr3t'
    const token = { name: 'access_token', value: secret }
    saveHistory('POST /reset/:token/:step', [
      {
        at: 1,
        method: 'POST',
        path: `/reset/${secret}/last?access_token=${secret}&page=2`,
        request: request({
          headers: [
            { name: 'X-Auth-Token', value: secret },
            { name: 'x-env', value: 'qa' },
          ],
          query: [token, { name: 'page', value: '2' }],
          form: [token],
          pathValues: { token: secret, step: 'last' },
          body: `{"user":{"password":"${secret}","name":"Jane"}}`,
        }),
        result: result({
          headers: { 'x-auth-token': secret, 'x-env': 'qa' },
          body: `{"accessToken":"${secret}","note":"${'x'.repeat(5000)}"}`,
        }),
      },
    ])
    const stored = local.get('dmsApi.tester.history.POST /reset/:token/:step')
    expect(stored).not.toContain(secret)
    const [saved] = loadHistory('POST /reset/:token/:step')
    expect(saved).toMatchObject({
      path: '/reset/[REDACTED]/last?access_token=[REDACTED]&page=2',
      request: {
        headers: [{ name: 'x-env', value: 'qa' }],
        query: [
          { name: 'access_token', value: '[REDACTED]' },
          { name: 'page', value: '2' },
        ],
        pathValues: { token: '[REDACTED]', step: 'last' },
      },
      result: { headers: { 'x-auth-token': '[REDACTED]', 'x-env': 'qa' } },
    })
    expect(JSON.parse(saved.request.body)).toEqual({
      user: { password: '[REDACTED]', name: 'Jane' },
    })
  })

  it('masks the one a call holds in several segments or in a part of one', () => {
    const saved = (route: string, path: string, token: string) => {
      const sent = request({ pathValues: { token } })
      saveHistory(route, [{ ...entry(1), path, request: sent }])
      return loadHistory(route)[0].path
    }
    expect(saved('GET /links/::token', '/links/s3/cr3t', 's3/cr3t')).toBe(
      '/links/[REDACTED]',
    )
    expect(saved('GET /links/:token.txt', '/links/s3.txt', 's3')).toBe(
      '/links/[REDACTED].txt',
    )
  })

  it('masks them without changing an integer past 2^53 beside them', () => {
    const body =
      '{"orderId":12345678901234567890,"ids":[-9007199254740993,7],"password":"s3cr3t"}'
    const masked = body.replace('s3cr3t', '[REDACTED]')
    saveHistory('POST /x', [
      { ...entry(1), request: request({ body }), result: result({ body }) },
    ])
    const [saved] = loadHistory('POST /x')
    expect(saved.request.body).toBe(masked)
    expect(saved.result.body).toBe(masked)
  })
})

describe('the end of a session', () => {
  const headers = [
    { name: 'x-env', value: 'qa' },
    { name: 'X-Auth-Token', value: 's3cr3t' },
  ]
  const draft = {
    request: request({ headers }),
    origin: 'edited',
    replay: null,
    result: null,
  } as const

  function fillTester() {
    saveHistory('GET /x', [entry(1)])
    saveDraft('GET /x', draft)
    saveCommonHeaders(headers)
    rememberConfirmedWrite('GET /x')
  }

  function kept() {
    return [...local.keys(), ...session.keys()].filter((key) =>
      key.startsWith('dmsApi.tester.'),
    )
  }

  beforeEach(() => {
    local.clear()
    session.clear()
    keepTesterDataOf('user-1')
  })

  it('forgets the calls, the drafts and the headers, in memory too, and nothing else', () => {
    fillTester()
    local.set('dmsApi.other', 'kept')
    keepTesterDataOf(null)
    expect(kept()).toEqual([])
    expect(local.get('dmsApi.other')).toBe('kept')
    keepTesterDataOf('user-1')
    expect(loadCommonHeaders()).toEqual([])
    expect(loadDraft('GET /x')).toBeNull()
  })

  it('stores nothing until someone signs in: a call answered late, a draft saved on leaving', () => {
    keepTesterDataOf(null)
    fillTester()
    expect(kept()).toEqual([])
    keepTesterDataOf('user-1')
    expect(loadCommonHeaders()).toEqual([])
  })

  it('keeps everything over a reload, and nothing for another account', () => {
    fillTester()
    keepTesterDataOf('user-1')
    expect(loadHistory('GET /x')).toHaveLength(1)
    expect(loadCommonHeaders()).toEqual(headers)
    keepTesterDataOf('user-2')
    expect(loadHistory('GET /x')).toEqual([])
    expect(loadCommonHeaders()).toEqual([])
  })

  function openTester() {
    const fields = useTesterFields()
    fields.session.activeRef = 'GET /x'
    const { commit } = useTesterCommit(fields, () => {})
    return {
      leave: () => {
        fields.session.unmounted = true
      },
      answer: (body: string) =>
        commit('GET /x', 'GET', '/x', request(), result({ body })),
    }
  }

  it('files a late answer for the user who sent the call, never for the next one', () => {
    const tester = openTester()
    tester.leave()
    tester.answer('in time')
    expect(loadHistory('GET /x')).toHaveLength(1)
    keepTesterDataOf('user-2')
    tester.answer('late')
    expect(loadHistory('GET /x')).toEqual([])
    expect(loadDraft('GET /x')).toBeNull()
  })

  it('writes nothing for a user another tab signed in from a tester left open', () => {
    const tester = openTester()
    tester.answer('of user 1')
    local.clear()
    for (const newValue of [null, 'user-2'])
      followOtherTabs({ key: OWNER_KEY, newValue })
    tester.answer('again')
    expect(loadHistory('GET /x')).toEqual([])
    openTester().answer('of user 2')
    expect(loadHistory('GET /x')).toHaveLength(1)
  })

  it('forgets what an earlier version stored without saying whose it was, or under the wrong user', () => {
    local.clear()
    local.set('dmsApi.tester.owner', 'user-1')
    local.set('dmsApi.tester.commonHeaders', JSON.stringify(headers))
    keepTesterDataOf('user-1')
    expect(loadCommonHeaders()).toEqual([])
    expect([...local.keys()]).toEqual([OWNER_KEY])
  })
})

describe('the credentials of a draft', () => {
  it('stay in memory: the storage holds them masked', () => {
    session.clear()
    keepTesterDataOf('user-1')
    const password = '{"password":"s3cr3t"}'
    const query = [{ name: 'access_token', value: 's3cr3t' }]
    saveDraft('POST /login', {
      request: request({ body: password, query }),
      origin: 'edited',
      replay: null,
      result: result({ body: password }),
    })
    expect([...session.values()].join()).not.toMatch(/s3cr3t|Bearer secret/)
    expect(loadDraft('POST /login')).toMatchObject({
      request: { body: password, query },
      result: { body: password },
    })
  })
})

describe('tester drafts', () => {
  beforeEach(() => {
    local.clear()
    session.clear()
  })

  it('keeps a draft per route for the session', () => {
    saveDraft('POST /api/orders', {
      request: request({ body: '{"edited":true}' }),
      origin: 'edited',
      replay: null,
      result: result(),
    })
    const draft = loadDraft('POST /api/orders')
    expect(draft?.request.body).toBe('{"edited":true}')
    expect(draft?.request.headers).toContainEqual({
      name: 'Authorization',
      value: 'Bearer secret',
    })
    expect(draft?.result?.status).toBe(201)
    expect(loadDraft('GET /api/orders')).toBeNull()
    saveDraft('POST /api/orders', null)
    expect(loadDraft('POST /api/orders')).toBeNull()
  })

  it('tells an edited request from its starting point', () => {
    const start = request({ headers: [] })
    expect(
      sameRequest(start, { ...start, headers: [{ name: '', value: '' }] }),
    ).toBe(true)
    expect(sameRequest(start, { ...start, body: '{"a":1}' })).toBe(false)
    expect(
      sameRequest(
        { ...start, bodyMode: 'none', body: 'x' },
        { ...start, bodyMode: 'none', body: 'y' },
      ),
    ).toBe(true)
  })

  it('starts without a body for GET and DELETE, with the session only where auth is expected', () => {
    const history: HistoryEntry[] = [
      {
        ...entry(1),
        request: request({ pathValues: { id: '10477' } }),
        result: result({ status: 200 }),
      },
    ]
    const route = (
      method: string,
      authStatus: 'required' | 'probable' | 'unknown',
      exampleBody: JsonValue = null,
    ) => ({ method, pathParams: ['id'], exampleBody, authStatus })
    expect(exampleRequest(route('DELETE', 'required'), history)).toMatchObject({
      bodyMode: 'none',
      body: '',
      pathValues: { id: '10477' },
      useSession: true,
    })
    expect(exampleRequest(route('GET', 'probable'), [])).toMatchObject({
      bodyMode: 'none',
      body: '',
      useSession: true,
    })
    expect(
      exampleRequest(route('POST', 'unknown', { a: 1 }), []),
    ).toMatchObject({
      bodyMode: 'json',
      body: '{\n  "a": 1\n}',
      headers: [],
      useSession: false,
    })
    expect(exampleRequest(route('PATCH', 'unknown'), [])).toMatchObject({
      bodyMode: 'json',
      body: '',
      pathValues: { id: '' },
    })
  })

  it('falls back on the path of the route’s last successful call, decoded', () => {
    const route = {
      method: 'GET',
      pathParams: ['id'],
      exampleBody: null,
      examplePath: { id: 'commande-%C3%A9' },
      authStatus: 'unknown' as const,
    }
    expect(exampleRequest(route, []).pathValues).toEqual({ id: 'commande-é' })
    expect(
      exampleRequest(route, [
        {
          ...entry(1),
          request: request({ pathValues: { id: '10477' } }),
          result: result({ status: 204 }),
        },
      ]).pathValues,
    ).toEqual({ id: '10477' })
  })

  it('keeps the headers of every route in this browser, credentials until reload', () => {
    saveCommonHeaders([
      { name: 'x-env', value: 'qa' },
      { name: 'Cookie', value: 'sid=1' },
      { name: 'Referer', value: 'https://a/?next=%2Fcb%3Ftoken%3D1' },
      { name: '', value: '' },
    ])
    expect(local.get('dmsApi.tester.commonHeaders')).toBe(
      JSON.stringify([{ name: 'x-env', value: 'qa' }]),
    )
    expect(loadCommonHeaders()).toEqual([
      { name: 'x-env', value: 'qa' },
      { name: 'Cookie', value: 'sid=1' },
      { name: 'Referer', value: 'https://a/?next=%2Fcb%3Ftoken%3D1' },
    ])
  })

  it('remembers the routes a write was confirmed on, for the session', () => {
    expect(hasConfirmedWrite('POST /api/orders')).toBe(false)
    rememberConfirmedWrite('POST /api/orders')
    rememberConfirmedWrite('POST /api/orders')
    expect(hasConfirmedWrite('POST /api/orders')).toBe(true)
    expect(hasConfirmedWrite('PUT /api/orders/:id')).toBe(false)
    expect(session.get('dmsApi.tester.confirmedWrites')).toBe(
      JSON.stringify(['POST /api/orders']),
    )
  })
})
