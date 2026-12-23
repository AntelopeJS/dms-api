import { computed, onBeforeUnmount, onMounted, ref, type Ref, watch } from 'vue'
import { listLayout, ROW_REM, type RouteSection } from '../utils/routeExplorer'

const INITIAL_HEIGHT_REM = 60
const REDRAW_STEP_REM = 10
const MARGIN_REM = 20

interface NearRowsOptions {
  /** The element that scrolls, the offset parent of `tree`. */
  scroller: Readonly<Ref<HTMLElement | null>>
  tree: Readonly<Ref<HTMLElement | null>>
  sections: Readonly<Ref<RouteSection[]>>
  collapsed: Readonly<Ref<ReadonlySet<string>>>
}

interface NearRows {
  /** Whether a section's row is in view or about to be. */
  isNear: (section: number, row: number) => boolean
  /** Reads what the scroller shows, to call on each of its scrolls. */
  measure: () => void
}

/** The rows of the route list worth drawing in full, by where it is scrolled. */
export function useNearRows({
  scroller,
  tree,
  sections,
  collapsed,
}: NearRowsOptions): NearRows {
  const top = ref(0)
  const height = ref(INITIAL_HEIGHT_REM)
  const layout = computed(() => listLayout(sections.value, collapsed.value))

  function isNear(section: number, row: number) {
    const offset = (layout.value.offsets[section] ?? 0) + row * ROW_REM
    return (
      offset > top.value - MARGIN_REM &&
      offset < top.value + REDRAW_STEP_REM + height.value + MARGIN_REM
    )
  }

  function measure() {
    const container = scroller.value
    const list = tree.value
    if (!container || !list?.offsetHeight) return
    const remPerPx = layout.value.height / list.offsetHeight
    const scrolled = (container.scrollTop - list.offsetTop) * remPerPx
    top.value = Math.floor(scrolled / REDRAW_STEP_REM) * REDRAW_STEP_REM
    height.value = container.clientHeight * remPerPx
  }

  let observer: ResizeObserver | undefined
  onMounted(() => {
    if (!scroller.value) return
    observer = new ResizeObserver(measure)
    observer.observe(scroller.value)
  })
  onBeforeUnmount(() => observer?.disconnect())
  watch(layout, measure, { flush: 'post' })

  return { isNear, measure }
}
