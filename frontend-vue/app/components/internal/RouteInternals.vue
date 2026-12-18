<script setup lang="ts">
import type { TableColumn } from '@nuxt/ui'
import { computed } from 'vue'
import type { RouteDetail } from '../../composables/useRouteDetail'

/** The documentation's last column: the pipeline a request meets, then the controller's internals. */
const props = defineProps<{ route: RouteDetail }>()

const { t } = useI18n()

const internalParameters = computed(() =>
  (props.route.inspection.parameters ?? []).filter(
    (parameter) => parameter.name || parameter.source !== 'unknown',
  ),
)
const internalProperties = computed(
  () => props.route.inspection.properties ?? [],
)

interface InternalRow {
  index: string
  name: string
  source: string
  type: string
  modifiers: number
}

const internalRows = computed<InternalRow[]>(() => [
  ...internalParameters.value.map((parameter) => ({
    index: String(parameter.index),
    name: parameter.name ?? parameter.decorator ?? '—',
    source: parameter.hint ?? parameter.source,
    type: parameter.inferredType,
    modifiers: parameter.modifierCount,
  })),
  ...internalProperties.value.map((property) => ({
    index: '—',
    name: property.key,
    source: property.decorator,
    type: t('api.routes.docs.class_member'),
    modifiers: property.modifierCount,
  })),
])

const internalColumns = computed<TableColumn<InternalRow>[]>(() => [
  { accessorKey: 'index', header: '#', meta: { class: { td: 'text-dimmed' } } },
  {
    accessorKey: 'name',
    header: t('api.routes.docs.internal_name'),
    meta: { class: { td: 'text-default' } },
  },
  { accessorKey: 'source', header: t('api.routes.docs.internal_source') },
  { accessorKey: 'type', header: t('api.routes.docs.internal_type') },
  {
    accessorKey: 'modifiers',
    header: t('api.routes.docs.internal_modifiers'),
    meta: { class: { th: 'text-right', td: 'text-right' } },
  },
])

const INTERNALS_TABLE_UI = {
  root: 'border-default border-t-thin',
  base: 'w-full text-xs',
  th: 'text-dimmed text-2xs h-auto border-b-0 bg-transparent px-2 py-2 font-label font-medium tracking-normal first:ps-4 last:pe-4',
  tbody: 'divide-default font-label',
  td: 'text-muted h-auto px-2 py-1.5 text-xs whitespace-normal first:ps-4 last:pe-4',
}

const PIPELINE_TONE = {
  prefix: 'info',
  handler: 'primary',
  postfix: 'neutral',
  monitor: 'neutral',
} as const
</script>

<template>
  <DmsCardPanel :title="t('api.routes.docs.pipeline')" :padded="false">
    <p class="text-dimmed px-4 pt-3 text-xs">
      {{ t('api.routes.docs.pipeline_description') }}
    </p>
    <ol class="flex flex-col gap-0 px-4 py-3">
      <li
        v-for="(step, index) in route.pipeline"
        :key="`${step.kind}-${step.name}-${index}`"
        class="flex items-center gap-3 py-1.5"
      >
        <span class="text-dimmed text-2xs w-5 text-right font-label">
          {{ index + 1 }}
        </span>
        <span class="min-w-0 grow">
          <span
            class="text-highlighted block truncate font-label text-xs"
            :class="step.kind === 'handler' && 'text-primary font-semibold'"
          >
            {{ step.name }}
          </span>
          <span class="text-dimmed text-2xs font-label">
            {{ t(`api.routes.docs.kind_${step.kind}`) }} ·
            {{ step.location }}
          </span>
        </span>
        <DmsStatusPill
          v-if="step.isAuth"
          tone="info"
          size="sm"
          dot="none"
          icon="i-ph-lock-simple"
          :label="t('api.routes.docs.auth')"
        />
        <DmsStatusPill
          :tone="PIPELINE_TONE[step.kind]"
          size="sm"
          dot="none"
          :label="t(`api.routes.docs.kind_${step.kind}`)"
        />
      </li>
    </ol>
  </DmsCardPanel>

  <UCollapsible
    v-if="internalRows.length"
    class="dms-card overflow-hidden rounded-(--dms-radius-card)"
  >
    <template #default="{ open }">
      <UButton
        color="neutral"
        variant="link"
        class="w-full justify-start gap-2 rounded-none px-4 py-3 text-sm font-normal"
      >
        <UIcon
          name="i-ph-caret-right"
          class="size-3.5 transition-transform"
          :class="open && 'rotate-90'"
        />
        {{ t('api.routes.docs.internals') }}
        <span class="text-dimmed text-xs">
          ·
          {{
            t(
              'api.routes.docs.internals_parameters',
              { count: internalParameters.length },
              internalParameters.length,
            )
          }},
          {{
            t(
              'api.routes.docs.internals_members',
              { count: internalProperties.length },
              internalProperties.length,
            )
          }}
        </span>
      </UButton>
    </template>
    <template #content>
      <UTable
        :data="internalRows"
        :columns="internalColumns"
        :ui="INTERNALS_TABLE_UI"
      />
    </template>
  </UCollapsible>
</template>
