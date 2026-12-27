import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadHistory } from '../app/utils/testerHistory'
import { answered, settle, testerBench } from './helpers/tester'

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
