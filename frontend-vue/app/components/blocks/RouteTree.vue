<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { formatCompactCount, formatCount } from '../../utils/format'
import {
  bySeverity,
  KEYBOARD_SETTLE_MS,
  METHOD_FILTERS,
  REVEAL_MARGIN_PX,
  groupRoutes,
  initialRoute,
  listedFolders,
  needsAttention,
  optionId,
  type RouteRow,
  type RouteState,
  STATE_ICON,
  stepFrom,
  walkedRoutes,
  windowParts,
} from '../../utils/routeExplorer'
import { closestMatch } from '../../utils/search'
import ApiMethodBadge from '../internal/ApiMethodBadge.vue'
import ApiPath from '../internal/ApiPath.vue'
import RouteTreeFooter from '../internal/RouteTreeFooter.vue'
import RouteTreeRow from '../internal/RouteTreeRow.vue'

defineOptions({ inheritAttrs: false })

const props = withDefaults(
  defineProps<{
    fetchUrl: string
    queryKey?: string
    /** The live feed (`LIVE_REQUESTS_TOPIC`): the list is read again on it. */
    realtimeTopic?: string
    /**
     * Anchor of the route's header (`RouteHeader`), its key path on the
     * page: a route chosen on a phone, where the detail sits below the list,
     * brings it into view.
     */
    detailBlock?: string
  }>(),
  {
    queryKey: 'route',
  },
)

const { t } = useI18n()
const { formatLocale: locale } = useRegionalFormat({ locale: 'format' })
const selection = useRouteSelection(props.queryKey)
const lastRoute = useLastRoute()
const routesRead = useApiData<{
  routes: RouteRow[]
  /** Minutes of traffic each state is judged on. */
  healthWindowMinutes?: number
  /** Minutes of traffic each request count covers. */
  requestsWindowMinutes?: number
}>(() => props.fetchUrl, { refreshOnPageRefresh: false })
const { data, error, pending } = routesRead
const refresh = () => routesRead.refresh()

usePageLiveRefresh(() => void refresh(), { realtimeTopic: props.realtimeTopic })

const search = ref('')
const method = ref('all')
const onlyAttention = ref(false)
const hideIdle = ref(false)
const collapsed = ref<Set<string>>(new Set())
const listOpen = ref(!selection.ref.value)
/** The route the keyboard asked for, until the page has loaded it. */
const cursor = ref<string | null>(null)
let settle: ReturnType<typeof setTimeout> | null = null
const searchInput = ref<{ inputRef?: HTMLInputElement } | null>(null)
const scroller = ref<HTMLElement | null>(null)
const tree = ref<HTMLElement | null>(null)
/** The fold toggle, shown only while the list sits above the detail. */
const foldToggle = ref<{ $el?: HTMLElement } | null>(null)

/** A filter switch as a full-width row: its label holds the text and a count. */
const SWITCH_ROW_UI = {
  root: 'items-center',
  wrapper: 'ms-2 grow',
  label:
    'text-muted text-md flex cursor-pointer items-center gap-2 font-normal',
}

const routes = computed(() => data.value?.routes ?? [])
const attentionCount = computed(
  () => routes.value.filter(needsAttention).length,
)
const idleCount = computed(
  () => routes.value.filter((route) => route.state === 'idle').length,
)
const indexOf = computed(
  () => new Map(routes.value.map((route, index) => [route.ref, index])),
)
const folderOf = computed(() => listedFolders(routes.value))

/** The listed route the URL names. */
const selected = computed(() => {
  const current = selection.ref.value
  if (!current) return null
  return routes.value.find((route) => route.ref === current) ?? null
})
const active = computed(() => cursor.value ?? selected.value?.ref ?? null)
const activeId = computed(() => {
  if (closedFolder.value) return folderId(closedFolder.value)
  const index = active.value ? indexOf.value.get(active.value) : undefined
  return index === undefined ? undefined : optionId(index)
})

function windowLabel(minutes: number | undefined) {
  if (!minutes) return null
  const { unit, amount } = windowParts(minutes)
  return t(`api.routes.window.${unit}`, { amount })
}
const healthWindow = computed(() =>
  windowLabel(data.value?.healthWindowMinutes),
)
const requestsWindow = computed(() =>
  windowLabel(data.value?.requestsWindowMinutes),
)

const methodItems = computed(() => [
  { label: t('api.routes.tree.all'), value: 'all' },
  ...METHOD_FILTERS.map((value) => ({
    label: value === 'DELETE' ? 'DEL' : value,
    value,
  })),
])

const visible = computed(() => {
  const needle = search.value.trim().toLowerCase()
  return routes.value.filter(
    (route) =>
      (method.value === 'all' || route.method === method.value) &&
      (!onlyAttention.value || needsAttention(route)) &&
      (!hideIdle.value || route.state !== 'idle') &&
      (!needle ||
        route.path.toLowerCase().includes(needle) ||
        route.handler.toLowerCase().includes(needle) ||
        (route.controller ?? '').toLowerCase().includes(needle)),
  )
})

const flatMode = computed(() => onlyAttention.value)
const folders = computed(() => groupRoutes(visible.value, folderOf.value))
const flat = computed(() =>
  flatMode.value
    ? bySeverity(visible.value)
    : folders.value.flatMap((folder) =>
        collapsed.value.has(folder.path) ? [] : folder.routes,
      ),
)
/** The routes the keyboard walks, a closed folder counting for one. */
const walked = computed(() =>
  flatMode.value
    ? flat.value
    : walkedRoutes(folders.value, collapsed.value, active.value),
)
/** The folder listing the active route. */
const activeFolder = computed(() =>
  flatMode.value
    ? undefined
    : folders.value.find((folder) =>
        folder.routes.some((route) => route.ref === active.value),
      )?.path,
)
/** That folder once closed: the list then points at it, not at the route. */
const closedFolder = computed(() =>
  activeFolder.value && collapsed.value.has(activeFolder.value)
    ? activeFolder.value
    : undefined,
)
/** What the list draws: its folders, or one flat run worst first. */
const sections = computed(() =>
  flatMode.value
    ? [{ path: null, routes: flat.value, worst: 'idle' as const }]
    : folders.value,
)
const { isNear, measure } = useNearRows({
  scroller,
  tree,
  sections,
  collapsed,
})
const allCollapsed = computed(
  () =>
    folders.value.length > 0 &&
    folders.value.every((folder) => collapsed.value.has(folder.path)),
)

const suggestion = computed(() =>
  search.value.trim() && visible.value.length === 0
    ? closestMatch(
        search.value.trim(),
        routes.value.map((route) => route.path),
      )
    : null,
)

function stateLabel(state: RouteState) {
  return t(`api.routes.state.${state.replace('-', '_')}`)
}

function requestsLabel(route: RouteRow) {
  const count = formatCount(route.requests, locale.value)
  return requestsWindow.value
    ? t(
        'api.routes.tree.requests_window',
        { count, window: requestsWindow.value },
        route.requests,
      )
    : t('api.routes.tree.requests', { count }, route.requests)
}

function folderId(path: string) {
  const place = folders.value.findIndex((folder) => folder.path === path)
  return `api-route-folder-${place}`
}

function toggleFolder(path: string) {
  const next = new Set(collapsed.value)
  if (next.has(path)) next.delete(path)
  else next.add(path)
  collapsed.value = next
}

/** A folder clicked: a cursor left on a folder the keyboard never opened goes. */
function clickFolder(path: string) {
  if (!settle) cursor.value = null
  toggleFolder(path)
}

function toggleAll() {
  if (!settle) cursor.value = null
  collapsed.value = allCollapsed.value
    ? new Set()
    : new Set(folders.value.map((folder) => folder.path))
}

function stopSettling() {
  if (settle) clearTimeout(settle)
  settle = null
}

/**
 * Scrolls the list, and only the list, until the active route shows: to the
 * nearest edge as the keyboard walks, in the middle on arrival so the route
 * reads with what surrounds it.
 */
function revealActive(center = false) {
  const container = scroller.value
  if (!container || !activeId.value) return
  const row = container.querySelector<HTMLElement>(`#${activeId.value}`)
  if (!row) return
  const top = row.offsetTop
  const bottom = top + row.offsetHeight
  const above = top < container.scrollTop
  const below = bottom > container.scrollTop + container.clientHeight
  if (!above && !below) return
  if (center) {
    container.scrollTop = top - (container.clientHeight - row.offsetHeight) / 2
  } else if (above) {
    container.scrollTop = top - REVEAL_MARGIN_PX
  } else {
    container.scrollTop = bottom - container.clientHeight + REVEAL_MARGIN_PX
  }
}

/** A route clicked: a history entry, and on a phone the detail comes up. */
async function choose(route: RouteRow) {
  stopSettling()
  cursor.value = null
  await selection.select(route.ref)
  if (!foldToggle.value?.$el?.checkVisibility()) return
  listOpen.value = false
  if (!props.detailBlock) return
  await nextTick()
  scrollToBlock(props.detailBlock, { block: 'start', behavior: 'smooth' })
}

/**
 * ↑ / ↓ walk the list at once and load the route reached once the keys rest,
 * replacing the history entry: Back then leaves the page. A closed folder
 * loads nothing.
 */
async function move(step: number) {
  const next = stepFrom(walked.value, active.value, step)
  if (!next) return
  cursor.value = next.ref
  await nextTick()
  revealActive()
  stopSettling()
  if (closedFolder.value) return
  settle = setTimeout(() => {
    settle = null
    void selection.select(next.ref, { replace: true })
  }, KEYBOARD_SETTLE_MS)
}

function clearFilters() {
  search.value = ''
  method.value = 'all'
  onlyAttention.value = false
  hideIdle.value = false
}

defineShortcuts({
  '/': () => {
    listOpen.value = true
    void nextTick(() => searchInput.value?.inputRef?.focus())
  },
})

/** ← closes the folder of the active route, → opens it and loads the route. */
function onFolderKey(event: KeyboardEvent) {
  const folder = activeFolder.value
  const key = closedFolder.value ? 'ArrowRight' : 'ArrowLeft'
  if (!folder || event.key !== key) return
  if (event.altKey || event.ctrlKey || event.metaKey) return
  event.preventDefault()
  stopSettling()
  toggleFolder(folder)
  void move(0)
}

function onListKey(event: KeyboardEvent) {
  onFolderKey(event)
  const length = walked.value.length
  const steps = new Map([
    ['ArrowDown', 1],
    ['ArrowUp', -1],
    ['Home', -length],
    ['End', length],
  ])
  const step = steps.get(event.key)
  if (step === undefined) return
  event.preventDefault()
  void move(step)
}

/** ↓ from the filter goes down into the list; Enter opens the first match. */
function onSearchKey(event: KeyboardEvent) {
  if (event.key === 'ArrowDown') {
    event.preventDefault()
    tree.value?.focus()
    void move(1)
  } else if (event.key === 'Enter' && flat.value[0]) {
    event.preventDefault()
    void choose(flat.value[0])
  }
}

onBeforeUnmount(stopSettling)

watch(
  routes,
  (all) => {
    if (selection.ref.value || all.length === 0) return
    const first = initialRoute(all, lastRoute.value)
    if (first) void selection.select(first.ref, { replace: true })
  },
  { immediate: true },
)

watch(selection.ref, (current) => {
  if (!settle) cursor.value = null
  if (current) lastRoute.value = current
})

watch(
  [() => selected.value?.ref, () => routes.value.length],
  async ([current]) => {
    if (!current) return
    const folder = folderOf.value.get(current)
    if (!flatMode.value && folder && collapsed.value.has(folder))
      toggleFolder(folder)
    await nextTick()
    revealActive(true)
  },
  { flush: 'post' },
)
onMounted(() => {
  if (selection.ref.value) lastRoute.value = selection.ref.value
  void nextTick(() => revealActive(true))
})

const count = (value: number) => formatCompactCount(value, locale.value)
</script>

<template>
  <DmsCardPanel
    :padded="false"
    class="flex flex-col overflow-hidden @5xl:max-h-[calc(100dvh-2rem)] @5xl:min-h-96"
  >
    <UButton
      ref="foldToggle"
      color="neutral"
      variant="ghost"
      class="text-md w-full justify-start gap-2 rounded-none px-3 py-2.5 text-left font-normal @5xl:hidden"
      :aria-expanded="listOpen"
      aria-controls="api-route-list"
      @click="listOpen = !listOpen"
    >
      <UIcon name="i-ph-tree-structure" class="text-muted size-4 shrink-0" />
      <template v-if="selected">
        <ApiMethodBadge :method="selected.method" size="sm" />
        <ApiPath :path="selected.path" class="grow" />
      </template>
      <span v-else class="text-default grow">
        {{ t('api.routes.tree.label') }}
      </span>
      <span class="text-dimmed text-2xs font-label tabular-nums">
        {{ formatCount(routes.length, locale) }}
      </span>
      <UIcon
        :name="listOpen ? 'i-ph-caret-up' : 'i-ph-caret-down'"
        class="text-muted size-3.5 shrink-0"
      />
    </UButton>

    <div
      id="api-route-list"
      class="border-default @max-5xl:border-t-thin flex min-h-0 flex-1 flex-col"
      :class="!listOpen && '@max-5xl:hidden'"
    >
      <div class="border-default border-b-thin flex flex-col gap-2.5 p-3">
        <UInput
          ref="searchInput"
          v-model="search"
          icon="i-ph-magnifying-glass"
          size="sm"
          :placeholder="t('api.routes.tree.search')"
          :aria-label="t('api.routes.tree.search')"
          @keydown="onSearchKey"
        >
          <template #trailing>
            <UKbd value="/" />
          </template>
        </UInput>
        <DmsSegmentedControl
          v-model="method"
          :items="methodItems"
          size="sm"
          variant="mono"
          block
          :aria-label="t('api.routes.tree.method')"
        />
        <USwitch v-model="onlyAttention" size="sm" :ui="SWITCH_ROW_UI">
          <template #label>
            <span class="grow">{{ t('api.routes.tree.only_attention') }}</span>
            <DmsStatusPill
              v-if="attentionCount"
              tone="warning"
              :label="String(attentionCount)"
              dot="none"
              size="sm"
            />
          </template>
        </USwitch>
        <USwitch v-model="hideIdle" size="sm" :ui="SWITCH_ROW_UI">
          <template #label>
            <span class="grow">{{ t('api.routes.tree.hide_idle') }}</span>
            <span
              v-if="idleCount"
              class="text-dimmed text-2xs font-label tabular-nums"
            >
              {{ formatCount(idleCount, locale) }}
            </span>
          </template>
        </USwitch>
      </div>

      <div
        ref="scroller"
        class="relative min-h-0 flex-1 overflow-y-auto py-1.5 @max-5xl:max-h-[50vh]"
        @scroll.passive="measure"
      >
        <p
          v-if="healthWindow && routes.length"
          class="text-dimmed text-2xs font-label px-3 pt-0.5 pb-1.5"
        >
          {{ t('api.routes.tree.window', { window: healthWindow }) }}
        </p>
        <div v-if="pending && !data" class="flex flex-col gap-2 px-3 py-2">
          <USkeleton v-for="index in 8" :key="index" class="h-6 w-full" />
        </div>
        <DmsEmptyState
          v-else-if="error && !data"
          size="sm"
          variant="error"
          :title="t('api.routes.tree.error')"
          :actions="[
            { label: t('api.common.retry'), onClick: () => refresh() },
          ]"
        />
        <DmsEmptyState
          v-else-if="routes.length === 0"
          size="sm"
          :title="t('api.routes.tree.empty_title')"
          :description="t('api.routes.tree.empty_description')"
        />
        <DmsEmptyState
          v-else-if="visible.length === 0"
          size="sm"
          variant="no-result"
          :title="
            search.trim()
              ? t('api.routes.tree.no_match', { search: search.trim() })
              : t('api.routes.tree.no_match_filters')
          "
          :actions="[
            {
              label: t('api.routes.tree.clear'),
              color: 'neutral',
              variant: 'outline',
              onClick: clearFilters,
            },
          ]"
        >
          <p v-if="suggestion" class="text-muted text-sm">
            {{ t('api.routes.tree.did_you_mean') }}
            <UButton
              color="primary"
              variant="link"
              class="hover:text-primary font-label p-0 align-baseline text-sm font-normal hover:underline"
              :label="suggestion"
              @click="search = suggestion"
            />
          </p>
        </DmsEmptyState>

        <div
          v-else
          ref="tree"
          role="tree"
          tabindex="0"
          class="focus:outline-none"
          :aria-label="t('api.routes.tree.label')"
          :aria-activedescendant="activeId"
          @keydown="onListKey"
        >
          <div
            v-for="(section, place) in sections"
            :id="section.path ? folderId(section.path) : undefined"
            :key="section.path ?? ''"
            :role="section.path ? 'treeitem' : 'none'"
            :aria-level="section.path ? 1 : undefined"
            :aria-expanded="
              section.path ? !collapsed.has(section.path) : undefined
            "
            :aria-label="section.path ?? undefined"
            class="mb-1"
          >
            <div
              v-if="section.path"
              class="hover:text-default font-label flex w-full cursor-pointer items-center gap-1.5 px-3 py-1.5 text-xs select-none"
              :class="
                section.path === closedFolder
                  ? 'bg-primary/10 text-highlighted'
                  : 'text-muted'
              "
              @click="clickFolder(section.path)"
            >
              <UIcon
                :name="
                  collapsed.has(section.path)
                    ? 'i-ph-caret-right'
                    : 'i-ph-caret-down'
                "
                class="size-3 shrink-0"
              />
              <span class="truncate">{{ section.path }}</span>
              <UIcon
                v-if="STATE_ICON[section.worst]"
                :name="STATE_ICON[section.worst]?.name"
                :class="STATE_ICON[section.worst]?.class"
                class="size-3 shrink-0"
                role="img"
                :aria-label="stateLabel(section.worst)"
              />
              <span class="grow" />
              <span
                class="text-dimmed tabular-nums"
                :title="
                  t('api.routes.tree.folder_routes', section.routes.length)
                "
              >
                {{ section.routes.length }}
              </span>
            </div>
            <div
              v-if="!section.path || !collapsed.has(section.path)"
              :role="section.path ? 'group' : 'none'"
            >
              <div
                v-for="(route, row) in section.routes"
                :id="optionId(indexOf.get(route.ref) ?? 0)"
                :key="route.ref"
                role="treeitem"
                :aria-level="section.path ? 2 : 1"
                :aria-selected="route.ref === active"
                :data-route="route.ref"
                class="group border-thin mx-1.5 flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-xs transition-colors"
                :class="
                  route.ref === active
                    ? 'border-primary/60 bg-primary/10 text-highlighted'
                    : 'hover:bg-elevated text-default border-transparent'
                "
                @click="choose(route)"
              >
                <RouteTreeRow
                  :route="route"
                  :prefix="section.path ?? ''"
                  :section="place"
                  :row="row"
                  :is-near="isNear"
                  :count="count"
                  :requests-label="requestsLabel"
                  :state-label="stateLabel"
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      <RouteTreeFooter
        :visible="visible"
        :routes="routes"
        :folders="folders"
        :flat-mode="flatMode"
        :all-collapsed="allCollapsed"
        :locale="locale"
        :toggle-all="toggleAll"
      />
    </div>
  </DmsCardPanel>
</template>
