<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import { computed } from 'vue'
import { isString } from '../../utils/guards'

/** Headers or parameters as a two-column list of names and values. */
const props = defineProps<{
  values: Record<string, string | string[]> | undefined | null
  empty: string
}>()

interface Entry {
  name: string
  value: string
}

const entries = computed<Entry[]>(() =>
  Object.entries(props.values ?? {}).map(([name, value]) => ({
    name,
    value: isString(value) ? value : JSON.stringify(value),
  })),
)

const COLUMNS: TableColumn<Entry>[] = [
  {
    accessorKey: 'name',
    meta: { class: { td: 'text-muted w-px align-top whitespace-nowrap' } },
  },
  { accessorKey: 'value' },
]

const UI = {
  root: 'border-default overflow-hidden rounded-md border-thin',
  base: 'w-full font-label text-xs',
  thead: 'hidden',
  tbody: 'divide-default',
  td: 'text-default h-auto px-3 py-1.5 text-xs whitespace-normal first:ps-3 last:pe-3 [overflow-wrap:anywhere]',
}
</script>

<template>
  <p v-if="entries.length === 0" class="text-dimmed text-sm">{{ empty }}</p>
  <UTable v-else :data="entries" :columns="COLUMNS" :ui="UI">
    <template #name-cell="{ row }">
      <bdi>{{ row.original.name }}</bdi>
    </template>
    <template #value-cell="{ row }">
      <bdi>{{ row.original.value }}</bdi>
    </template>
  </UTable>
</template>
