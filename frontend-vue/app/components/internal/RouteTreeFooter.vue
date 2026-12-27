<script setup lang="ts">
import { formatCount } from '../../utils/format'
import type { ExplorerRoute, RouteFolder } from '../../utils/routeExplorer'

defineProps<{
  visible: ExplorerRoute[]
  routes: ExplorerRoute[]
  folders: RouteFolder[]
  flatMode: boolean
  allCollapsed: boolean
  locale: string
  toggleAll: () => void
}>()

const { t } = useI18n()
</script>

<template>
  <div
    class="border-default text-dimmed text-2xs border-t-thin font-label flex items-center gap-2 px-3 py-2"
  >
    <span class="min-w-0">
      {{
        t(
          flatMode ? 'api.routes.tree.footer_flat' : 'api.routes.tree.footer',
          {
            shown: formatCount(visible.length, locale),
            total: formatCount(routes.length, locale),
            folders: folders.length,
          },
          folders.length,
        )
      }}
    </span>
    <span class="grow" />
    <UTooltip
      v-if="!flatMode && folders.length > 1"
      :text="
        allCollapsed
          ? t('api.routes.tree.expand_all')
          : t('api.routes.tree.collapse_all')
      "
    >
      <UButton
        size="xs"
        color="neutral"
        variant="ghost"
        square
        class="shrink-0"
        :icon="allCollapsed ? 'i-ph-caret-up-down' : 'i-ph-caret-line-up'"
        :aria-label="
          allCollapsed
            ? t('api.routes.tree.expand_all')
            : t('api.routes.tree.collapse_all')
        "
        @click="toggleAll"
      />
    </UTooltip>
    <UKbd value="↑" size="sm" class="shrink-0 @max-5xl:hidden" />
    <UKbd value="↓" size="sm" class="shrink-0 @max-5xl:hidden" />
  </div>
</template>
