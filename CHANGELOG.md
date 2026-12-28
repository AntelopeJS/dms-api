# Changelog

## v0.16.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.15.0...v0.16.0)

### 🚀 Enhancements

- Move to dms 0.34, with the corrections of the review ([#298](https://github.com/AntelopeJS/dms-api/pull/298))

### 🔥 Performance

- **routes:** Read only the columns a contract uses ([#285](https://github.com/AntelopeJS/dms-api/pull/285))
- **logs:** Count whole past days by the hour in the histogram ([#286](https://github.com/AntelopeJS/dms-api/pull/286))
- **routes:** Stop reading an idle route's older calls in its detail ([#295](https://github.com/AntelopeJS/dms-api/pull/295))
- **logs:** Keep the settled part of a request table's total for 5 minutes ([#284](https://github.com/AntelopeJS/dms-api/pull/284))
- **request-log:** Count the repeats of a failure in an outage ([#287](https://github.com/AntelopeJS/dms-api/pull/287))
- **routes:** Read only the new calls of an open route ([#288](https://github.com/AntelopeJS/dms-api/pull/288))
- **monitoring:** Read the 7D pages once a minute ([#289](https://github.com/AntelopeJS/dms-api/pull/289))

### 🩹 Fixes

- Correct the defects a review of the console found ([#278](https://github.com/AntelopeJS/dms-api/pull/278))
- Correct what the logs and the routes table store ([#282](https://github.com/AntelopeJS/dms-api/pull/282))
- **statistics:** Count each window's own requests ([#291](https://github.com/AntelopeJS/dms-api/pull/291))
- **tester:** Keep integers past 2^53 in snippets and in the history ([#290](https://github.com/AntelopeJS/dms-api/pull/290))
- **settings:** Take no body limit above the one of the module ([#293](https://github.com/AntelopeJS/dms-api/pull/293))
- **overview:** Link each figure to the requests it counts ([#296](https://github.com/AntelopeJS/dms-api/pull/296))
- Log a streamed response as streamed and survive odd names and versions ([#292](https://github.com/AntelopeJS/dms-api/pull/292))

### ✅ Tests

- **e2e:** Make the Tester checks fail on a wrong page, and fix the docs ([#294](https://github.com/AntelopeJS/dms-api/pull/294))

### 🤖 CI

- **journeys:** Run the journeys in three shards without unread restarts ([#279](https://github.com/AntelopeJS/dms-api/pull/279))
- **e2e:** Run the smoke journeys in two shards and every journey in six ([#280](https://github.com/AntelopeJS/dms-api/pull/280))
- Drop the ubuntu job, whose gate verdict already is ([#281](https://github.com/AntelopeJS/dms-api/pull/281))

#### ⚠️ Breaking Changes

- Move to dms 0.34, with the corrections of the review ([#298](https://github.com/AntelopeJS/dms-api/pull/298))

  - **Update this module together with `@antelopejs/dms` 0.34**,
  `@antelopejs/interface-dms` 0.24 and `@antelopejs/core` 1.27.2.

### ❤️ Contributors

- Antony Rizzitelli

## v0.15.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.14.0...v0.15.0)

### 🔥 Performance

- **traffic:** Judge only the hours of the log that changed on each step ([#269](https://github.com/AntelopeJS/dms-api/pull/269))
- **logs:** Count the period of a request table once per load ([#270](https://github.com/AntelopeJS/dms-api/pull/270))
- **request-log:** Read the matched route from the request context ([#266](https://github.com/AntelopeJS/dms-api/pull/266))

### 🩹 Fixes

- **stop:** Log no failure for the background work a stop cuts ([#271](https://github.com/AntelopeJS/dms-api/pull/271))
- Bound periods, redact more of the request logs, and sync settings across instances ([#274](https://github.com/AntelopeJS/dms-api/pull/274))
- **routes:** Drop the chart dot rule the DMS takes over ([#265](https://github.com/AntelopeJS/dms-api/pull/265))
- **request-log:** Count in 5xx every request a paused page counts ([#267](https://github.com/AntelopeJS/dms-api/pull/267))

### 📖 Documentation

- Merge the nine pages into five ([#268](https://github.com/AntelopeJS/dms-api/pull/268))

### 📦 Build

- **deps:** Move to DMS 0.33 and core 1.27 ([#275](https://github.com/AntelopeJS/dms-api/pull/275))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#273](https://github.com/AntelopeJS/dms-api/pull/273))

#### ⚠️ Breaking Changes

- **deps:** Move to DMS 0.33 and core 1.27 ([#275](https://github.com/AntelopeJS/dms-api/pull/275))

### ❤️ Contributors

- Antony Rizzitelli

## v0.14.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.13.1...v0.14.0)

### 🚀 Enhancements

- Event store: logs and events in an opt-in database ([#258](https://github.com/AntelopeJS/dms-api/pull/258))

### 🔥 Performance

- A cheaper route list, faster dev reloads and a smaller package ([#254](https://github.com/AntelopeJS/dms-api/pull/254))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#247](https://github.com/AntelopeJS/dms-api/pull/247))
- **deps:** Update pnpm to v10.34.10 ([#249](https://github.com/AntelopeJS/dms-api/pull/249))
- **deps:** Update node.js types ([#248](https://github.com/AntelopeJS/dms-api/pull/248))
- **deps:** Update antelopejs packages ([#250](https://github.com/AntelopeJS/dms-api/pull/250))
- **deps:** Update antelopejs packages ([#255](https://github.com/AntelopeJS/dms-api/pull/255))
- **deps:** Update dependency @antelopejs/tooling-configs to ~0.12.0 ([#256](https://github.com/AntelopeJS/dms-api/pull/256))
- **deps:** Update dependency @antelopejs/mongodb to v1.9.3 ([#261](https://github.com/AntelopeJS/dms-api/pull/261))

#### ⚠️ Breaking Changes

- Event store: logs and events in an opt-in database ([#258](https://github.com/AntelopeJS/dms-api/pull/258))

### ❤️ Contributors

- Antony Rizzitelli

### ⚠️ Breaking changes

The request logs and the statistics moved to the project's event store. A project without one stops at start with `dms-api requires @antelopejs/interface-event-store`. Before you upgrade, run `ajs project modules add @antelopejs/event-store-database`, or add its entry to the `modules` map of `antelope.config.ts`:

```ts
"event-store-database": {
  source: {
    type: "package",
    package: "@antelopejs/event-store-database",
    version: "~0.1.0",
  },
},
```

- The logs already captured stay in their `request_log` table, and the console reads them as before. No row moves.
- The statistics are copied from the `routes_statistics` table in the background at each start. Nothing writes to that table any more, and a later release drops it.
- The copy runs again an hour after each start. After a rolling deploy that lasted more than an hour, restart one instance to copy what the last old one counted.
- A lower retention does not delete the days in the `routes_statistics` table. They come back if you raise the retention and restart the project, until the table is dropped.
- Logs and statistics past their retention are deleted once a night instead of every hour.
- A request can take a few seconds to show in the console.
- Sorted by duration, slowest first, the logs end with the requests whose duration was not measured. PostgreSQL used to list them first.
- On MongoDB, use a release of `@antelopejs/mongodb` later than 1.9.3. Versions 1.9.1 and 1.9.2 return requests of the same date in no fixed order. Version 1.9.3 does not list the newest first among requests of the same status or duration.

## v0.13.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.13.0...v0.13.1)

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.9 ([#242](https://github.com/AntelopeJS/dms-api/pull/242))
- Design systems that restyle shape, type, shell and charts, with… ([#245](https://github.com/AntelopeJS/dms-api/pull/245))
- **deps:** Update antelopejs packages (ANT-4121) ([#246](https://github.com/AntelopeJS/dms-api/pull/246))

### ❤️ Contributors

- Antony Rizzitelli

## v0.13.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.12.0...v0.13.0)

### 🩹 Fixes

- **deps:** Accept interface-dms 0.21.0 and dms 0.31.1 ([#240](https://github.com/AntelopeJS/dms-api/pull/240))

### ❤️ Contributors

- Antony Rizzitelli

## v0.12.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.11.1...v0.12.0)

### 🏡 Chore

- **deps:** Dms, dms-frontend and api ready to release together on… ([#238](https://github.com/AntelopeJS/dms-api/pull/238))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.11.0...v0.11.1)

### 🩹 Fixes

- **user-deleted:** Erase a deleted user from every request log field, checked by the user-data contract ([#234](https://github.com/AntelopeJS/dms-api/pull/234))
- **user-deleted:** Erase a deleted user named in a repeated query parameter ([#235](https://github.com/AntelopeJS/dms-api/pull/235))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.7 ([#232](https://github.com/AntelopeJS/dms-api/pull/232))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.11.8 ([#236](https://github.com/AntelopeJS/dms-api/pull/236))

### ❤️ Contributors

- Antony Rizzitelli

## v0.11.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.10.1...v0.11.0)

### 🩹 Fixes

- **deps:** Bump interface-dms to ~0.19.0 and dms to ~0.28.0 ([#231](https://github.com/AntelopeJS/dms-api/pull/231))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.10.0...v0.10.1)

### 🩹 Fixes

- Pin stable dms, mongodb and api in the e2e playground ([#224](https://github.com/AntelopeJS/dms-api/pull/224))

### 📖 Documentation

- Drop AGENTS.md prose that a check or script states ([#227](https://github.com/AntelopeJS/dms-api/pull/227))

### 📦 Build

- **knip:** Check frontend-vue with the tooling-configs 0.11 preset ([#226](https://github.com/AntelopeJS/dms-api/pull/226))
- **deps:** Depend on the stable tooling-configs 0.11.1 ([#228](https://github.com/AntelopeJS/dms-api/pull/228))
- **knip:** Run knip in full and block, bump tooling-configs to ~0.11.4 ([#230](https://github.com/AntelopeJS/dms-api/pull/230))

### 🏡 Chore

- **playground:** Align dms, mongodb and automation ranges with latest ([#225](https://github.com/AntelopeJS/dms-api/pull/225))
- **deps:** Update antelopejs packages ([#229](https://github.com/AntelopeJS/dms-api/pull/229))

### ❤️ Contributors

- Antony Rizzitelli

## v0.10.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.9.1...v0.10.0)

### 🚀 Enhancements

- Automation triggers, actions and data node for API health, routes and requests ([#167](https://github.com/AntelopeJS/dms-api/pull/167))
- Promote work/2026-12-06-fix-the-bugs-and-gaps-found-in-the-2026-93556d1c to main ([#221](https://github.com/AntelopeJS/dms-api/pull/221))

### 🩹 Fixes

- **deps:** Lock @antelopejs/dms 0.25.10 and dms-frontend 0.11.18 ([#208](https://github.com/AntelopeJS/dms-api/pull/208))
- **deps:** Restore interface-dms and dms-frontend floors ([#211](https://github.com/AntelopeJS/dms-api/pull/211))
- **gdpr:** Pseudonymise a deleted member's request logs ([#222](https://github.com/AntelopeJS/dms-api/pull/222))
- Promote work/2026-12-04-design-system-rollout-land-alessaloisio-63196624 to main ([#214](https://github.com/AntelopeJS/dms-api/pull/214))
- **deps:** Depend on the stable @antelopejs/interface-api, @antelopejs/interface-database, @antelopejs/interface-database-decorators, @antelopejs/interface-dms, @antelopejs/dms, @antelopejs/dms-eslint-plugin, @antelopejs/dms-frontend and @antelopejs/interface-data-api

### 📦 Build

- **deps:** Move @antelopejs/tooling-configs to 0.10.20 ([#209](https://github.com/AntelopeJS/dms-api/pull/209))
- **deps:** Move @antelopejs/tooling-configs to 0.10.21 ([#210](https://github.com/AntelopeJS/dms-api/pull/210))

### 🏡 Chore

- **deps:** Update antelopejs packages ([#207](https://github.com/AntelopeJS/dms-api/pull/207))
- **deps:** Update antelopejs packages ([#212](https://github.com/AntelopeJS/dms-api/pull/212))
- **deps:** Update antelopejs tooling configs ([#213](https://github.com/AntelopeJS/dms-api/pull/213))

### ❤️ Contributors

- Antony Rizzitelli
- Thomas

## v0.9.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.9.0...v0.9.1)

### 🩹 Fixes

- **deps:** Land eslint 10 and the antelopejs package updates ([#201](https://github.com/AntelopeJS/dms-api/pull/201))
- **lint:** Satisfy antelopejs(no-inherited-key-lookup) ([#204](https://github.com/AntelopeJS/dms-api/pull/204))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.19 ([#196](https://github.com/AntelopeJS/dms-api/pull/196))
- **deps:** Update antelopejs packages ([#202](https://github.com/AntelopeJS/dms-api/pull/202))

### ❤️ Contributors

- Antony Rizzitelli

## v0.9.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.8.0...v0.9.0)

### 🩹 Fixes

- **deps:** Move to tooling-configs 0.10.18, core 1.25 and dms 0.25.7 ([#198](https://github.com/AntelopeJS/dms-api/pull/198))

### 📦 Build

- **deps:** Move to @antelopejs/dms 0.25.2 ([#191](https://github.com/AntelopeJS/dms-api/pull/191))
- **deps:** Move to @antelopejs/tooling-configs 0.10.15 ([#192](https://github.com/AntelopeJS/dms-api/pull/192))

### 🏡 Chore

- **deps:** Update non-major dependencies ([#185](https://github.com/AntelopeJS/dms-api/pull/185))
- **deps:** Update antelopejs packages ([#193](https://github.com/AntelopeJS/dms-api/pull/193))
- **deps:** Update dependency @antelopejs/tooling-configs to v0.10.16 ([#194](https://github.com/AntelopeJS/dms-api/pull/194))

### ✅ Tests

- **package:** Build the tarball without blocking the vitest worker ([#195](https://github.com/AntelopeJS/dms-api/pull/195))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.8.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.7.6...v0.8.0)

### 📦 Build

- Adopt tooling-configs 0.10.7 and a 24-hour minimum release age ([#172](https://github.com/AntelopeJS/dms-api/pull/172))
- **deps:** Update @vitejs/plugin-vue to 6.0.11 keeping the vite override ([#180](https://github.com/AntelopeJS/dms-api/pull/180))
- **deps:** Move to @antelopejs/dms 0.24.3 and dms-frontend 0.11.12 ([#181](https://github.com/AntelopeJS/dms-api/pull/181))
- **ci:** Move to tooling-configs 0.10.11 and run sync ([#182](https://github.com/AntelopeJS/dms-api/pull/182))
- **deps:** Move to @antelopejs/dms 0.25.0 and tooling-configs 0.10.14 ([#187](https://github.com/AntelopeJS/dms-api/pull/187))
- **deps:** Require @antelopejs/dms-frontend 0.11.11 and @antelopejs/dms 0.25 ([#189](https://github.com/AntelopeJS/dms-api/pull/189))

### 🏡 Chore

- **deps:** Update dependency oxlint-tsgolint to v7.0.2008 ([#177](https://github.com/AntelopeJS/dms-api/pull/177))
- **deps:** Update dependency rimraf to v6.1.4 ([#178](https://github.com/AntelopeJS/dms-api/pull/178))
- **deps:** Update dependency @antelopejs/core to v1.24.8 ([#173](https://github.com/AntelopeJS/dms-api/pull/173))
- **deps:** Pin dependencies ([#169](https://github.com/AntelopeJS/dms-api/pull/169))
- **deps:** Update dependency @antelopejs/interface-dms-automation to v0.7.3 ([#175](https://github.com/AntelopeJS/dms-api/pull/175))
- **deps:** Update antelopejs tooling configs ([#184](https://github.com/AntelopeJS/dms-api/pull/184))
- **deps:** Update dependency @antelopejs/core to v1.24.9 ([#183](https://github.com/AntelopeJS/dms-api/pull/183))

### ✅ Tests

- Keep the monitor hero and smoke journeys off clock boundaries ([#179](https://github.com/AntelopeJS/dms-api/pull/179))
- **e2e:** Send the journeys' traffic one call per millisecond ([#188](https://github.com/AntelopeJS/dms-api/pull/188))

### 🤖 CI

- **e2e:** Install Chromium's system packages only when the runner lacks one ([#190](https://github.com/AntelopeJS/dms-api/pull/190))

#### ⚠️ Breaking Changes

- **deps:** Require @antelopejs/dms-frontend 0.11.11 and @antelopejs/dms 0.25 ([#189](https://github.com/AntelopeJS/dms-api/pull/189))

### ❤️ Contributors

- Antony Rizzitelli
- dada-sudo

## v0.7.6

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.7.5...v0.7.6)

### 🤖 CI

- Typecheck the frontend tests in pnpm run typecheck ([#171](https://github.com/AntelopeJS/dms-api/pull/171))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.5

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.7.4...v0.7.5)

### 🩹 Fixes

- **api:** Answer 4xx refusals with translation keys ([#168](https://github.com/AntelopeJS/dms-api/pull/168))

### 🏡 Chore

- **deps:** Update dependency @antelopejs/core to v1.24.7 ([#170](https://github.com/AntelopeJS/dms-api/pull/170))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.4

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.7.3...v0.7.4)

### 📦 Build

- **deps:** Move to interface-dms 0.16, dms 0.23 and zod 4 ([#164](https://github.com/AntelopeJS/dms-api/pull/164))

### 🏡 Chore

- Adopt tooling-configs 0.10 and bring frontend-vue under the comment rule ([#165](https://github.com/AntelopeJS/dms-api/pull/165))

### ✅ Tests

- **e2e:** Drop the knownFailures entry dms 0.22 fixed and the dms-control CI names ([#161](https://github.com/AntelopeJS/dms-api/pull/161))

### 🤖 CI

- Re-sync the AntelopeJS pack for the release app ([#162](https://github.com/AntelopeJS/dms-api/pull/162))
- Stop forwarding the retired RELEASE_GITHUB_TOKEN ([#163](https://github.com/AntelopeJS/dms-api/pull/163))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.3

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.7.2...v0.7.3)

### 🩹 Fixes

- **settings:** Cap the stored body capture limit at the config value ([#156](https://github.com/AntelopeJS/dms-api/pull/156))

### 📦 Build

- **deps:** Depend on the interface-dms 0.15 preview for the release train ([#158](https://github.com/AntelopeJS/dms-api/pull/158))
- **deps:** Move the dms previews to the released stable versions ([#160](https://github.com/AntelopeJS/dms-api/pull/160))

### 🏡 Chore

- Promote next to main ([#148](https://github.com/AntelopeJS/dms-api/pull/148))
- Promote next to main ([#150](https://github.com/AntelopeJS/dms-api/pull/150))
- Delete the verify-dms-api harness ([#154](https://github.com/AntelopeJS/dms-api/pull/154))

### ✅ Tests

- **e2e:** Drive the undriven flows and run every journey in the merge queue ([#151](https://github.com/AntelopeJS/dms-api/pull/151))
- Port the dms-api inventory journeys off dms-control ([#152](https://github.com/AntelopeJS/dms-api/pull/152))
- Run the e2e kit and the journeys off the verify skill folder ([#153](https://github.com/AntelopeJS/dms-api/pull/153))
- Accept a 3 or 4 minute count in the monitor hero journey ([#157](https://github.com/AntelopeJS/dms-api/pull/157))

### 🤖 CI

- Cache and export both dms-control and dms-e2e e2e names ([#155](https://github.com/AntelopeJS/dms-api/pull/155))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.2

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.7.1...v0.7.2)

### 🔥 Performance

- **traffic:** Count past days per route, minute and status in the database ([#147](https://github.com/AntelopeJS/dms-api/pull/147))

### 🩹 Fixes

- **frontend:** Parse the tester body from unknown and run verify-source in CI ([#146](https://github.com/AntelopeJS/dms-api/pull/146))
- **deps:** Depend on the stable @antelopejs/dms and @antelopejs/tooling-configs

### 📦 Build

- Move to @antelopejs/tooling-configs 0.8 and the three-tier CI ([#141](https://github.com/AntelopeJS/dms-api/pull/141))

### 🏡 Chore

- **deps:** Move to core 1.24, dms 0.20.2, dms-frontend 0.11.4 and the batch drivers ([#140](https://github.com/AntelopeJS/dms-api/pull/140))

### ✅ Tests

- **e2e:** Run the verify skill's journeys as a Playwright suite in CI ([#143](https://github.com/AntelopeJS/dms-api/pull/143))

### ❤️ Contributors

- Antony Rizzitelli

## v0.7.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.7.0...v0.7.1)

### 🩹 Fixes

- **deps:** Accept interface-dms-automation 0.7, the line dms-automation 0.11 provides ([#139](https://github.com/AntelopeJS/dms-api/pull/139))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.7.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.6.4...v0.7.0)

### 🚀 Enhancements

- ⚠️  Move to interface-dms 0.14 and dms 0.20 ([#138](https://github.com/AntelopeJS/dms-api/pull/138))

### 💅 Refactors

- Drop duplicate-import and config suppressions ([#133](https://github.com/AntelopeJS/dms-api/pull/133))
- **memo:** Type each memo by its computation instead of casting ([#134](https://github.com/AntelopeJS/dms-api/pull/134))
- **request-log:** Parse bodies at the boundary and drop the last suppressions ([#135](https://github.com/AntelopeJS/dms-api/pull/135))

### ✅ Tests

- **frontend:** Compare backend-boundary paths without rewriting separators ([#137](https://github.com/AntelopeJS/dms-api/pull/137))

### 🤖 CI

- Run the CI on Windows beside Linux ([#136](https://github.com/AntelopeJS/dms-api/pull/136))

#### ⚠️ Breaking Changes

- ⚠️  Move to interface-dms 0.14 and dms 0.20 ([#138](https://github.com/AntelopeJS/dms-api/pull/138))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.6.4

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.6.3...v0.6.4)

### 🔥 Performance

- **request-log:** Classify each body key once per redaction pass ([#131](https://github.com/AntelopeJS/dms-api/pull/131))

### 📦 Build

- **deps:** Bump @antelopejs/tooling-configs to 0.5.0 ([#130](https://github.com/AntelopeJS/dms-api/pull/130))
- **deps:** Bump @antelopejs/tooling-configs to 0.5.1 ([#132](https://github.com/AntelopeJS/dms-api/pull/132))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.6.3

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.6.2...v0.6.3)

### 🚀 Enhancements

- **skills:** Add the verify-dms-api verification skill ([#100](https://github.com/AntelopeJS/dms-api/pull/100))

### 🔥 Performance

- **verify:** Wait for the dashboard's ready marker in openPage ([#121](https://github.com/AntelopeJS/dms-api/pull/121))

### 🩹 Fixes

- **playground:** Update the lockfile to @antelopejs/core 1.21.0 ([#119](https://github.com/AntelopeJS/dms-api/pull/119))
- **verify:** Map the request-log prune and retention impact to the retention feature ([#122](https://github.com/AntelopeJS/dms-api/pull/122))
- **settings:** Refuse a request-log retention under 1 day at start ([#125](https://github.com/AntelopeJS/dms-api/pull/125))
- **tester:** Name x-antelopejs-api-source in the docs and the Tester hint ([#126](https://github.com/AntelopeJS/dms-api/pull/126))
- **logs:** Draw a past range in at most 120 bars ([#129](https://github.com/AntelopeJS/dms-api/pull/129))

### 📖 Documentation

- **request-logs:** Say J steps to the next request and K to the previous one ([#124](https://github.com/AntelopeJS/dms-api/pull/124))
- Say the API console is owner-only ([#123](https://github.com/AntelopeJS/dms-api/pull/123))
- **readme:** Open with the AntelopeJS DMS module kit ([#128](https://github.com/AntelopeJS/dms-api/pull/128))

### 📦 Build

- **deps:** Bump @antelopejs packages to the 2026-11-06 releases ([#118](https://github.com/AntelopeJS/dms-api/pull/118))
- **deps:** Bump @antelopejs/dms to 0.18.2 and drop verify publish ([#127](https://github.com/AntelopeJS/dms-api/pull/127))

### 🏡 Chore

- Remove the .amp directory ([#114](https://github.com/AntelopeJS/dms-api/pull/114))
- **verify:** Remove seeded runs from the verification skill ([#115](https://github.com/AntelopeJS/dms-api/pull/115))
- **ci:** Remove the weekly mutation caller ([#116](https://github.com/AntelopeJS/dms-api/pull/116))

### 🤖 CI

- Call ci-node.yml@v1 ([#117](https://github.com/AntelopeJS/dms-api/pull/117))
- Run the build in its own job beside the checks ([#120](https://github.com/AntelopeJS/dms-api/pull/120))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.6.2

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.6.1...v0.6.2)

### 🏡 Chore

- Land the cleanup campaign on main ([#113](https://github.com/AntelopeJS/dms-api/pull/113))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.6.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.6.0...v0.6.1)

### 🩹 Fixes

- **routes:** Write one row per route across replicas ([#96](https://github.com/AntelopeJS/dms-api/pull/96))

### 📖 Documentation

- **github:** Send questions and ideas to Discord ([#97](https://github.com/AntelopeJS/dms-api/pull/97))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))

## v0.6.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.5.1...v0.6.0)

### 🚀 Enhancements

- **frontend:** Enforce the backend boundary in production builds ([#61](https://github.com/AntelopeJS/dms-api/pull/61))

### 🩹 Fixes

- **frontend:** Present API failures through the core presenter ([#92](https://github.com/AntelopeJS/dms-api/pull/92))

### 💅 Refactors

- Clean up the tests, comments, types and oversize files ([#59](https://github.com/AntelopeJS/dms-api/pull/59))
- Clear the residual ratchet findings ([#62](https://github.com/AntelopeJS/dms-api/pull/62))
- **amp:** Narrow the forwarded location header with a JSDoc type guard ([#65](https://github.com/AntelopeJS/dms-api/pull/65))

### 📖 Documentation

- **changelog:** Breaking changes of dms-api 0.5.1 ([#54](https://github.com/AntelopeJS/dms-api/pull/54))
- **readme:** Link the DMS in the opening line ([#80](https://github.com/AntelopeJS/dms-api/pull/80))
- **readme:** Use one Discord invite ([#77](https://github.com/AntelopeJS/dms-api/pull/77))
- Name DMS 0.11 and renderer 0.9, and ignore the playground's frontend build ([#55](https://github.com/AntelopeJS/dms-api/pull/55))

### 📦 Build

- **deps:** Bump @antelopejs/tooling-configs to 0.2.17 ([#66](https://github.com/AntelopeJS/dms-api/pull/66))

### 🏡 Chore

- Adopt the guardrail pack from tooling-configs 0.2.0 ([#56](https://github.com/AntelopeJS/dms-api/pull/56))
- Configure Renovate with the shared preset ([#57](https://github.com/AntelopeJS/dms-api/pull/57))

### ✅ Tests

- **skills:** Add eval cases for dms-api skills ([#58](https://github.com/AntelopeJS/dms-api/pull/58))

### ❤️ Contributors

- Antony Rizzitelli ([@Upd4ting](http://github.com/Upd4ting))
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.5.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.5.0...v0.5.1)

### ⚠️ Breaking changes

This patch release contains breaking changes. Ranges such as `^0.5.0` resolve to it.

- Requires `@antelopejs/dms` 0.11 (`>=0.11.0 <1.0.0`), `@antelopejs/interface-dms` `>=0.9.0 <1.0.0` and the renderer `@antelopejs/dms-frontend` 0.9 (`>=0.9.0 <0.10.0`). Projects on DMS 0.10 must stay on 0.5.0.
- Raised floors: `@antelopejs/interface-database` `>=0.1.11` and `@antelopejs/interface-database-decorators` `>=0.1.10` ([#53](https://github.com/AntelopeJS/dms-api/pull/53)).

### 📖 Documentation

- **changelog:** Upgrade notes of dms-api 0.5.0 ([#52](https://github.com/AntelopeJS/dms-api/pull/52))

### 📦 Build

- Run on @antelopejs/dms 0.11, interface-dms 0.9 and dms-frontend 0.9 ([#53](https://github.com/AntelopeJS/dms-api/pull/53))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.5.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.4.2...v0.5.0)

### Upgrade notes

- Runs on `@antelopejs/dms` 0.10 (`@antelopejs/interface-dms >=0.8.0`) and builds its frontend with `@antelopejs/dms-frontend` 0.8.
- i18n keys removed: `api.request.position` (the request drawer shows the DMS's own position, [#44](https://github.com/AntelopeJS/dms-api/pull/44)), and `api.overview.no_previous`, `api.routes.statistics.no_baseline`, `api.routes.statistics.vs_previous` (the figures use the DMS comparison, [#45](https://github.com/AntelopeJS/dms-api/pull/45)). A project that overrides them can drop its overrides.

### 🚀 Enhancements

- **frontend:** The frontend registration as a pure function, declared as dmsFrontend ([#50](https://github.com/AntelopeJS/dms-api/pull/50))
- **pages:** Adopt the DMS page toolbar on Overview, Routes and Request logs ([#41](https://github.com/AntelopeJS/dms-api/pull/41))
- **pages:** Compare Overview and Routes with the previous period or nothing ([#45](https://github.com/AntelopeJS/dms-api/pull/45))
- **logs:** Open a request in a resizable drawer instead of the side panel ([#44](https://github.com/AntelopeJS/dms-api/pull/44))
- **logs:** Make the request histogram follow the page's period ([#47](https://github.com/AntelopeJS/dms-api/pull/47))

### 🩹 Fixes

- **logs:** Return the path of a request opened by its id ([#42](https://github.com/AntelopeJS/dms-api/pull/42))
- **routes:** Open the Routes page on its default route before it renders ([#46](https://github.com/AntelopeJS/dms-api/pull/46))
- **overview:** Keep the hero and the first row one height while they load ([#48](https://github.com/AntelopeJS/dms-api/pull/48))
- **settings:** Offer the module default on the settings form's fields ([#49](https://github.com/AntelopeJS/dms-api/pull/49))

### 📦 Build

- Run on @antelopejs/dms 0.10 and @antelopejs/dms-frontend 0.8 ([#51](https://github.com/AntelopeJS/dms-api/pull/51))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Maxime Westhoven ([@mwesto](http://github.com/mwesto))

## v0.4.2

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.4.1...v0.4.2)

### 🩹 Fixes

- Install API frontend from the root workspace ([#37](https://github.com/AntelopeJS/dms-api/pull/37))
- **frontend:** Run on @antelopejs/dms-frontend 0.7 ([#43](https://github.com/AntelopeJS/dms-api/pull/43))

### 📖 Documentation

- Clarify learning paths and illustrate real outcomes ([#40](https://github.com/AntelopeJS/dms-api/pull/40))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.4.0...v0.4.1)

### 📖 Documentation

- Add user guide and module skill ([#33](https://github.com/AntelopeJS/dms-api/pull/33))
- Make dense guide sections easier to scan ([#36](https://github.com/AntelopeJS/dms-api/pull/36))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.4.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.3.0...v0.4.0)

### 🚀 Enhancements

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#35](https://github.com/AntelopeJS/dms-api/pull/35))

#### ⚠️ Breaking Changes

- ⚠️  Migrate to DMS 0.9 and renderer 0.6 ([#35](https://github.com/AntelopeJS/dms-api/pull/35))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.3.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.2.0...v0.3.0)

### 🏡 Chore

- **deps:** ⚠️  Require @antelopejs/dms 0.8 and interface-dms 0.6 ([#31](https://github.com/AntelopeJS/dms-api/pull/31))

### 🤖 CI

- Speed up pipeline ([#30](https://github.com/AntelopeJS/dms-api/pull/30))

#### ⚠️ Breaking Changes

- **deps:** ⚠️  Require @antelopejs/dms 0.8 and interface-dms 0.6 ([#31](https://github.com/AntelopeJS/dms-api/pull/31))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.2.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.7...v0.2.0)

### 🚀 Enhancements

- ⚠️  Redesign the API console on DMS 0.7 as backend block pages ([#28](https://github.com/AntelopeJS/dms-api/pull/28))

### 🏡 Chore

- **playground:** Open module source ranges ([#26](https://github.com/AntelopeJS/dms-api/pull/26))

#### ⚠️ Breaking Changes

- ⚠️  Redesign the API console on DMS 0.7 as backend block pages ([#28](https://github.com/AntelopeJS/dms-api/pull/28))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.7

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.6...v0.1.7)

### 🚀 Enhancements

- **frontend-vue:** Declare the @antelopejs/dms-frontend releases the layer supports ([#22](https://github.com/AntelopeJS/dms-api/pull/22))

### ❤️ Contributors

- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.1.6

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.5...v0.1.6)

### 💅 Refactors

- **pages:** Let the routes and logs pages fill the panel ([#25](https://github.com/AntelopeJS/dms-api/pull/25))

### 🏡 Chore

- **lint:** Check @antelopejs/interface-* ranges ([#24](https://github.com/AntelopeJS/dms-api/pull/24))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.5

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.4...v0.1.5)

### 🩹 Fixes

- **db:** Make route statistics updates atomic and key route lookups on method and uri ([#21](https://github.com/AntelopeJS/dms-api/pull/21))

### 🏡 Chore

- **playground:** Move to @antelopejs/dms-frontend 0.3.2 ([#20](https://github.com/AntelopeJS/dms-api/pull/20))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>
- Alessandro Aloisio ([@alessaloisio](http://github.com/alessaloisio))

## v0.1.4

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.3...v0.1.4)

### 🩹 Fixes

- Route playground through public gateway ([#13](https://github.com/AntelopeJS/dms-api/pull/13))

### 💅 Refactors

- **build:** Merge tsconfig.build.json into tsconfig.json ([#15](https://github.com/AntelopeJS/dms-api/pull/15))

### 🏡 Chore

- **playground:** Configure DMS JWT secret ([#12](https://github.com/AntelopeJS/dms-api/pull/12))

### 🤖 CI

- **release:** Release next from a dedicated branch and restore requireCommits ([#16](https://github.com/AntelopeJS/dms-api/pull/16))
- **release:** Reference the shared release workflows through v1 ([#17](https://github.com/AntelopeJS/dms-api/pull/17))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.3

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.2...v0.1.3)

### 🩹 Fixes

- **frontend:** Use DMS client-only component ([#11](https://github.com/AntelopeJS/dms-api/pull/11))

### 🏡 Chore

- Use supported DMS CLI commands ([#9](https://github.com/AntelopeJS/dms-api/pull/9))
- **orb:** Add playground services and lifecycle setup ([#10](https://github.com/AntelopeJS/dms-api/pull/10))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.2

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.1...v0.1.2)

### 💅 Refactors

- **frontend:** Import the SDK through #dms/frontend-module ([#8](https://github.com/AntelopeJS/dms-api/pull/8))

### 🏡 Chore

- Require @antelopejs/core 1.7 ([#6](https://github.com/AntelopeJS/dms-api/pull/6))
- Align community files with the organization defaults ([#7](https://github.com/AntelopeJS/dms-api/pull/7))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.1.1

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.1.0...v0.1.1)

## v0.1.0

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.0.2...v0.1.0)

### 🩹 Fixes

- **frontend:** ⚠️  Register the frontend module under its package name ([#3](https://github.com/AntelopeJS/dms-api/pull/3))

#### ⚠️ Breaking Changes

- **frontend:** ⚠️  Register the frontend module under its package name ([#3](https://github.com/AntelopeJS/dms-api/pull/3))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

## v0.0.2

[compare changes](https://github.com/AntelopeJS/dms-api/compare/v0.0.1...v0.0.2)

### 🏡 Chore

- Regenerate lockfiles against the published DMS packages ([#1](https://github.com/AntelopeJS/dms-api/pull/1))
- **release:** Skip the npm auth pre-flight for trusted publishing ([#2](https://github.com/AntelopeJS/dms-api/pull/2))

### ❤️ Contributors

- Antony Rizzitelli <rizzitelli.antony@pm.me>

