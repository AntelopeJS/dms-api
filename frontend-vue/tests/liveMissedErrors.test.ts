import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { setCurrentPageLive } from '../../node_modules/@antelopejs/dms/frontend-vue/layers/dms-ui/app/build/composables/live/currentPageLive'
import { createPageLiveController } from '../../node_modules/@antelopejs/dms/frontend-vue/layers/dms-ui/app/build/composables/live/pageLiveController'
import { usePageLive } from '../../node_modules/@antelopejs/dms/frontend-vue/layers/dms-ui/app/composables/live/usePageLive'
import { useLiveMissedErrors } from '../app/composables/useLiveMissedErrors'

const TOPIC = 'api:monitor:requests'

interface Message {
  topic: string
  type: string
  payload: { statusCode: number }
}

afterEach(() => {
  setCurrentPageLive(null)
  vi.unstubAllGlobals()
})

describe('useLiveMissedErrors', () => {
  it('counts in 5xx the failed request a block had not read when the page paused (fails when only what arrives paused is tallied)', () => {
    const handlers: Array<(message: Message) => void> = []
    vi.stubGlobal('window', {})
    vi.stubGlobal('isDmsHydrating', () => false)
    vi.stubGlobal('usePageLive', usePageLive)
    vi.stubGlobal('useRealtimeTopic', (_topic: string, handler: () => void) =>
      handlers.push(handler),
    )
    const controller = createPageLiveController('modules.api.logs', {
      maxRate: 5,
    })
    setCurrentPageLive(controller)
    const scope = effectScope()
    scope.run(() => useLiveMissedErrors(TOPIC))
    const block = controller.subscribe(() => {})
    const tell = (statusCode: number) => {
      const message = { topic: TOPIC, type: 'request', payload: { statusCode } }
      for (const handler of handlers) handler(message)
      block.trigger(message)
    }

    tell(200)
    tell(500)
    controller.pause()

    expect(controller.missedCount.value).toBe(1)
    expect(controller.missedDetail.value?.params).toEqual({ count: 1 })

    tell(503)

    expect(controller.missedCount.value).toBe(2)
    expect(controller.missedDetail.value?.params).toEqual({ count: 2 })

    scope.stop()
    controller.dispose()
  })
})
