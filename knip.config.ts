import { antelopeKnipConfig } from "@antelopejs/tooling-configs/knip";

/** The journey tests run under their own Vitest config, which Knip does not read. */
export default antelopeKnipConfig({
  entry: ["tests/**/*.journeys.test.ts", "tests/helpers/journeys-setup.ts"],
  project: ["tests/**/*.ts"],
});
