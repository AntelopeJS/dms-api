<script setup lang="ts">
import { computed, ref } from 'vue'
import { isBigInt, isNumber, isObject, isString } from '../../utils/guards'

/** A JSON value as a foldable tree; a folded branch renders nothing below it. */
const props = withDefaults(
  defineProps<{
    value: unknown
    name?: string | number
    depth?: number
  }>(),
  { name: undefined, depth: 0 },
)

/** Levels open at first. */
const OPEN_DEPTH = 2

const { t } = useI18n()

const isBranch = computed(() => isObject(props.value))
const isArray = computed(() => Array.isArray(props.value))
const entries = computed(() =>
  isObject(props.value) ? Object.entries(props.value) : [],
)
const open = ref(props.depth < OPEN_DEPTH)

const summary = computed(() => {
  const count = entries.value.length
  return isArray.value
    ? `[ ${t('api.request.json_items', { count }, count)} ]`
    : `{ ${t('api.request.json_keys', { count }, count)} }`
})

const leaf = computed(() =>
  isBigInt(props.value) ? String(props.value) : JSON.stringify(props.value),
)
const leafTone = computed(() => {
  if (props.value === null) return 'text-dimmed'
  if (isString(props.value)) return 'text-success'
  if (isNumber(props.value) || isBigInt(props.value)) return 'text-info'
  return 'text-warning'
})
</script>

<template>
  <div class="font-label text-xs leading-relaxed">
    <template v-if="isBranch">
      <UButton
        color="neutral"
        variant="ghost"
        :icon="open ? 'i-ph-caret-down' : 'i-ph-caret-right'"
        class="max-w-full gap-1 rounded px-0.5 py-0 text-left text-xs leading-relaxed font-normal"
        :ui="{ leadingIcon: 'text-dimmed size-3' }"
        :aria-expanded="open"
        @click="open = !open"
      >
        <span v-if="name !== undefined" class="text-muted">
          <bdi class="after:content-[':']">{{ name }}</bdi>
        </span>
        <span class="text-dimmed">{{ summary }}</span>
      </UButton>
      <div v-if="open" class="border-default border-l-thin ml-1.5 pl-3">
        <ApiJsonTree
          v-for="[key, child] in entries"
          :key="key"
          :name="isArray ? Number(key) : key"
          :value="child"
          :depth="depth + 1"
        />
      </div>
    </template>
    <div v-else class="flex gap-1 pl-4 [overflow-wrap:anywhere]">
      <span v-if="name !== undefined" class="text-muted shrink-0">
        <bdi class="after:content-[':']">{{ name }}</bdi>
      </span>
      <bdi :class="leafTone">{{ leaf }}</bdi>
    </div>
  </div>
</template>
