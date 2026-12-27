import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadDraft, loadHistory } from '../app/utils/testerHistory'
import {
  answered,
  routeDetail,
  settle,
  sourceToken,
  testerBench,
} from './helpers/tester'

let bench: ReturnType<typeof testerBench>

beforeEach(() => {
  bench = testerBench()
})

afterEach(() => {
  bench.unmountAll()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const refused = (status: number) =>
  Response.json({ error: 'DMS tester request failed' }, { status })

describe('a call without an answer of the API', () => {
  it('shows and files a 502, which the API may have received', async () => {
    const { tester } = bench.mount()
    void tester.send()
    await settle()
    await bench.answer(0, answered('first'))
    void tester.send()
    await settle()
    await bench.answer(1, refused(502))
    expect(tester.result.value?.error).toBe('proxy_failed')
    expect(
      loadHistory('POST /api/orders').map((entry) => entry.result.error),
    ).toEqual(['proxy_failed', undefined])
    expect(bench.presentError).not.toHaveBeenCalled()
  })

  it('says a call is cancelled when its answer was already arriving', async () => {
    const { tester } = bench.mount()
    void tester.send()
    await settle()
    const bodies: ReadableStreamDefaultController[] = []
    const body = new ReadableStream({
      start: (controller) => void bodies.push(controller),
    })
    await bench.answer(0, new Response(body))
    tester.cancel()
    bodies[0]?.error(new DOMException('aborted', 'AbortError'))
    await vi.waitFor(() => expect(tester.sending.value).toBe(false))
    await settle()
    expect(tester.result.value?.error).toBe('aborted')
    expect(loadHistory('POST /api/orders')).toEqual([])
  })

  it('only notifies of a call refused before it left', async () => {
    const { tester } = bench.mount()
    void tester.send()
    await settle()
    await bench.answer(0, refused(413))
    expect(tester.result.value).toBeNull()
    expect(loadHistory('POST /api/orders')).toEqual([])
    expect(bench.presentError).toHaveBeenCalledOnce()
  })
})

describe('the draft of a route', () => {
  it('keeps what was typed just before another route was opened, however long it loads', async () => {
    vi.useFakeTimers()
    const { tester } = bench.mount()
    tester.editBody('{"typed":true}')
    await settle()
    bench.route.value = null
    await settle()
    vi.advanceTimersByTime(1000)
    bench.route.value = routeDetail('GET', '/api/customers')
    await settle()
    expect(loadDraft('POST /api/orders')?.request.body).toBe('{"typed":true}')
  })

  it('goes once the fields are back to the example', async () => {
    vi.useFakeTimers()
    const { tester } = bench.mount()
    tester.editBody('{"typed":true}')
    await settle()
    vi.advanceTimersByTime(1000)
    expect(loadDraft('POST /api/orders')).not.toBeNull()
    tester.resetToExample()
    await settle()
    vi.advanceTimersByTime(1000)
    expect(loadDraft('POST /api/orders')).toBeNull()
  })
})

describe('the history of a route', () => {
  const bodies = () =>
    loadHistory('POST /api/orders').map((entry) => entry.result.body)

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
  })

  async function send(tester: ReturnType<typeof bench.mount>['tester']) {
    vi.setSystemTime(Date.now() + 1000)
    void tester.send()
    await settle()
  }

  it('keeps the calls of two browser tabs, newest first', async () => {
    const one = bench.mount().tester
    const two = bench.mount().tester
    await send(one)
    await bench.answer(0, answered('tab one'))
    await send(two)
    await bench.answer(1, answered('tab two'))
    await send(one)
    await bench.answer(2, answered('tab one again'))
    expect(bodies()).toEqual(['tab one again', 'tab two', 'tab one'])
    expect(one.history.value.map((entry) => entry.result.body)).toEqual(
      bodies(),
    )
  })

  it('keeps a call answered while the Tester was closed', async () => {
    const first = bench.mount()
    await send(first.tester)
    first.unmount()
    const { tester } = bench.mount()
    await bench.answer(0, answered('late'))
    await send(tester)
    await bench.answer(1, answered('new'))
    expect(bodies()).toEqual(['new', 'late'])
  })

  it('stops at 25 calls, the oldest dropped', async () => {
    const { tester } = bench.mount()
    for (let call = 0; call < 27; call++) {
      await send(tester)
      await bench.answer(call, answered(String(call)))
    }
    expect(bodies()).toEqual(
      Array.from({ length: 25 }, (_, index) => String(26 - index)),
    )
  })
})

describe('a call that waits for its source token', () => {
  function heldTokens() {
    const grants: Array<() => void> = []
    bench.askToken.mockImplementation(
      () => new Promise((resolve) => grants.push(() => resolve(sourceToken()))),
    )
    return grants
  }

  it('leaves once, however often Send is pressed meanwhile', async () => {
    const grants = heldTokens()
    const { tester } = bench.mount()
    void tester.send()
    await settle()
    void tester.send()
    await settle()
    grants[0]?.()
    await settle()
    await bench.answer(0, answered('ok'))
    grants[1]?.()
    await settle()
    expect(bench.sent).toHaveLength(1)
    void tester.send()
    await settle()
    expect(bench.sent).toHaveLength(2)
  })

  it('leaves as it was confirmed, whatever was typed since', async () => {
    bench.route.value = routeDetail('DELETE', '/api/orders/:id')
    const grants = heldTokens()
    const { tester } = bench.mount()
    tester.pathValues.id = '1'
    tester.headers.push(tester.row('x-env', 'qa'))
    await settle()
    void tester.send()
    await settle()
    tester.pathValues.id = '2'
    tester.headers.splice(0)
    grants[0]?.()
    await settle()
    expect(bench.sent).toMatchObject([
      { path: '/api/orders/1', headers: { 'x-env': 'qa' } },
    ])
  })
})
