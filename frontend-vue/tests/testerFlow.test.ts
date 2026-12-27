import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadHistory } from '../app/utils/testerHistory'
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
