import { onMounted, onScopeDispose, watch } from 'vue'

const MS_PER_SECOND = 1_000
const MS_PER_DAY = 86_400_000

/** How long the event store may take to return a request the live feed told. */
const READABLE_MS = 5_000

/** The page's `live` option (`liveMode()`, server side): seconds between two reads. */
export interface LiveRates {
  maxRate?: number
  slowRateAfter?: { period: string; maxRate: number }
}

/**
 * Has a live page read its blocks once more when the last request the feed
 * told, or one sent just before the page opened, is surely readable. The feed
 * tells each request once: a paused page counts every message as a new
 * request, one that would only ask for a read included.
 *
 * It waits one interval of the page. The figures of the Overview and of the
 * Routes may be up to 5 seconds old when the server answers, and their pages are
 * read at most every 10 and 15 seconds. The request list is read from the store.
 *
 * The read waits until no block has to wait for its turn: the DMS counts a read
 * that still waits when the page pauses as a missed request. It is owed while
 * the page is paused.
 */
export function useLiveLateRead(topic: string, rates: LiveRates) {
  const live = usePageLive()
  const period = useApiPeriod()
  let readableAt: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  function isSlow({ period: from }: { period: string }): boolean {
    if (!period.value) return false
    const { range } = period.value
    if (!range) return true
    const spanMs = range.to.getTime() - range.from.getTime()
    return spanMs >= Number.parseInt(from, 10) * MS_PER_DAY
  }

  function intervalMs(): number {
    const { maxRate = 0, slowRateAfter } = rates
    const isSlowed = slowRateAfter && isSlow(slowRateAfter)
    return (isSlowed ? slowRateAfter.maxRate : maxRate) * MS_PER_SECOND
  }

  function readOnceReadable() {
    clearTimeout(timer)
    if (readableAt === undefined || live.isPaused.value) return
    const freeAt = (live.lastUpdatedAt.value ?? 0) + intervalMs()
    const waitMs = Math.max(readableAt, freeAt) - Date.now()
    if (waitMs > 0) {
      timer = setTimeout(readOnceReadable, waitMs)
      return
    }
    readableAt = undefined
    refreshLivePageBlocks()
  }

  function oweRead() {
    readableAt = Date.now() + Math.max(READABLE_MS, intervalMs())
    readOnceReadable()
  }

  useRealtimeTopic(topic, (event) => {
    if ('type' in event) oweRead()
  })
  onMounted(oweRead)
  watch(live.isPaused, readOnceReadable)
  onScopeDispose(() => clearTimeout(timer))
}
