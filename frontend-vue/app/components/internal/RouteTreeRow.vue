<script setup lang="ts">
import { computed } from 'vue'
import {
  type RouteRow,
  type RouteState,
  STATE_DOT,
  STATE_ICON,
} from '../../utils/routeExplorer'
import ApiMethodBadge from './ApiMethodBadge.vue'
import ApiPath from './ApiPath.vue'

defineOptions({ inheritAttrs: false })

/**
 * What a row of the route list shows: its reference alone until it comes near
 * the view, then the route in full for good.
 */
const props = defineProps<{
  route: RouteRow
  /** The folder the route sits in, dimmed in its path. */
  prefix: string
  /** The place of the route's section in the list, and of the row in it. */
  section: number
  row: number
  isNear: (section: number, row: number) => boolean
  count: (value: number) => string
  requestsLabel: (route: RouteRow) => string
  stateLabel: (state: RouteState) => string
}>()

const drawn = computed<boolean>(
  (before) => before || props.isNear(props.section, props.row),
)
</script>

<template>
  <template v-if="drawn">
    <ApiMethodBadge :method="route.method" size="sm" />
    <ApiPath :path="route.path" :prefix="prefix" class="grow" />
    <span
      class="text-dimmed text-2xs font-label tabular-nums"
      :title="requestsLabel(route)"
    >
      {{ count(route.requests) }}
    </span>
    <UIcon
      v-if="STATE_ICON[route.state]"
      :name="STATE_ICON[route.state]?.name"
      :class="STATE_ICON[route.state]?.class"
      class="size-3.5 shrink-0"
      role="img"
      :aria-label="stateLabel(route.state)"
    />
    <span
      v-else
      class="rounded-pill mx-1 size-1.5 shrink-0"
      :class="STATE_DOT[route.state]"
      role="img"
      :aria-label="stateLabel(route.state)"
    />
  </template>
  <span v-else class="font-label truncate leading-5">{{ route.ref }}</span>
</template>
