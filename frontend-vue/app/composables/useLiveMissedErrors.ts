import { watch } from 'vue'

/** First status of the server errors the paused toggle counts apart. */
const SERVER_ERROR_STATUS = 500

/**
 * Gives the page's DMS live toggle the server errors among the new requests it
 * counts while paused: "Paused · 40 new requests · 2 in 5xx", which the
 * request table's paused strip shows too. The live feed (`topic`) tells each
 * captured request with its `statusCode`; the tally starts again on resume.
 * Browser only; the DMS clears the detail on resume.
 *
 * A DMS without `usePageLive().onMissed()` only lets it tally what arrives
 * while paused, not a request the pause cut short.
 */
export function useLiveMissedErrors(topic: string) {
  const live = usePageLive()
  let serverErrors = 0

  function tally(statusCode: number) {
    if (!(statusCode >= SERVER_ERROR_STATUS)) return
    serverErrors += 1
    live.setMissedDetail({
      text: '$api.live_mode.server_errors',
      params: { count: serverErrors },
      tone: 'error',
    })
  }

  if (live.onMissed) {
    live.onMissed((event) => {
      if (event.topic === topic) tally(Number(event.payload?.statusCode))
    })
  } else {
    useRealtimeTopic(topic, (event) => {
      if (live.isPaused.value && 'payload' in event) {
        tally(Number(event.payload?.statusCode))
      }
    })
  }

  watch(live.isPaused, (paused) => {
    if (!paused) serverErrors = 0
  })
}
