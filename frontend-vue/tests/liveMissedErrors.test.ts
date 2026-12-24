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

/** A live page whose request list is read at most every 5 seconds. */
function livePage(pageLive: () => object = usePageLive) {
  const handlers: Array<(message: Message) => void> = []
  vi.stubGlobal('window', {})
  vi.stubGlobal('isDmsHydrating', () => false)
  vi.stubGlobal('usePageLive', pageLive)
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
  const stop = () => {
    scope.stop()
    controller.dispose()
  }
  return { controller, tell, stop }
}

describe('useLiveMissedErrors', () => {
  it('counts in 5xx the failed request a block had not read when the page paused (fails when only what arrives paused is tallied)', () => {
    const { controller, tell, stop } = livePage()

    tell(200)
    tell(500)
    controller.pause()

    expect(controller.missedCount.value).toBe(1)
    expect(controller.missedDetail.value?.params).toEqual({ count: 1 })

    tell(503)

    expect(controller.missedCount.value).toBe(2)
    expect(controller.missedDetail.value?.params).toEqual({ count: 2 })
    stop()
  })

  it('still counts what arrives paused on a DMS without onMissed (fails when onMissed is called unguarded, or nothing replaces it)', () => {
    const { controller, tell, stop } = livePage(() => ({
      ...usePageLive(),
      onMissed: undefined,
    }))

    tell(200)
    controller.pause()
    tell(503)

    expect(controller.missedDetail.value?.params).toEqual({ count: 1 })
    stop()
  })
})
