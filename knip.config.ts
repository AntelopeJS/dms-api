import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

/** The journey tests run under their own Vitest config, which Knip does not read. */
const { workspaces } = antelopeKnipConfig({
  entry: ["tests/**/*.journeys.test.ts", "tests/helpers/journeys-setup.ts"],
  project: ["tests/**/*.ts"],
});

export default {
  workspaces: {
    ...workspaces,
    /**
     * Knip loads `vitest.config.ts` through jiti, which cannot transform the
     * Vite 8 that `@vitejs/plugin-vue` imports. The preset's entries already
     * name the config and the tests, so the Vitest plugin reads no config.
     */
    "frontend-vue": { ...workspaces?.["frontend-vue"], vitest: { config: [] } },
  },
};
