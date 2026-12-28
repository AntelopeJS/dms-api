import { setTimeout as sleep } from "node:timers/promises";
import { isOn, num, settled, traffic, openPage } from "../../api.mjs";

/** @typedef {import("../../api.mjs").Ctx} Ctx */
/** @typedef {import("../../api.mjs").Tab} Tab */

/** Long enough for a paused page to count a request twice, were the feed to tell it again 5 seconds later. */
const TOLD_AGAIN_MS = 8_000;

/**
 * Opens a live Overview and waits until it owes no read and its blocks, read at
 * most every 10 seconds, read the next request at once. A read still waiting
 * when the page pauses would count as a missed request.
 *
 * @param {Ctx} ctx The journey
 * @param {Tab} tab The signed-in tab
 */
async function openIdleOverview(ctx, tab) {
  await openPage(tab, "/modules/api/overview");
  await ctx.verify("live and idle", [
    isOn(tab, { role: "button", name: "Live" }),
    tab.shows(/Traffic & errors\s+0\s/i),
    tab.shows(/Updated 1[2-9] s ago/, { timeoutMs: 45_000 }),
  ]);
}

/** The overview journeys about the Live and Pause key. */
export const liveShortcut = [
  {
    id: "l-switches-the-page-between-live-and-pause",
    title: "the L key pauses the Overview, which then counts the requests it did not read, the choice holds on the Routes and Request logs pages, and a second press makes the page live again",
    entryPoint: "/modules/api/overview",
    async run(/** @type {Ctx} */ ctx) {
      await traffic(ctx, "before the pause", [{ path: "/fx/ok", count: 2 }]);
      await settled(ctx, "counted", "/overview/health", (body) => num(body, "metrics", "requests") === 2);
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openPage(tab, "/modules/api/overview");
      await ctx.verify("live by default", [isOn(tab, { role: "button", name: "Live" })]);
      await tab.press("l");
      await ctx.verify("L pauses", [isOn(tab, { role: "button", name: "Pause" })]);
      await traffic(ctx, "while paused", [{ path: "/fx/ok", count: 2 }, { path: "/fx/boom", count: 1 }]);
      await ctx.verify("the paused page counts what it did not read", [tab.shows(/Paused · 3 new requests · 1 in 5xx/)]);
      await openPage(tab, "/modules/api/routes");
      await ctx.verify("the Routes page is paused too", [isOn(tab, { role: "button", name: "Pause" })]);
      await openPage(tab, "/modules/api/logs");
      await ctx.verify("and the Request logs", [isOn(tab, { role: "button", name: "Pause" })]);
      await tab.press("l");
      await ctx.verify("L makes it live again", [isOn(tab, { role: "button", name: "Live" })]);
      await openPage(tab, "/modules/api/overview");
      await ctx.verify("the Overview is live", [isOn(tab, { role: "button", name: "Live" })]);
    },
  },
  {
    id: "a-paused-page-counts-each-missed-request-once",
    title: "a paused Overview counts a lone 5xx once, still 8 seconds later, and never one it read before the pause",
    entryPoint: "/modules/api/overview",
    async run(/** @type {Ctx} */ ctx) {
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openIdleOverview(ctx, tab);
      await traffic(ctx, "just before the pause", [{ path: "/fx/boom", count: 1 }]);
      await ctx.verify("the page read its blocks for it", [tab.shows(/Updated \d s ago/, { timeoutMs: 9000 })]);
      await tab.press("l");
      await sleep(TOLD_AGAIN_MS);
      await ctx.verify("the request read before the pause is not new", [
        isOn(tab, { role: "button", name: "Pause" }),
        tab.shows(/new request/, { not: true, timeoutMs: 1000 }),
      ]);
      await traffic(ctx, "while paused", [{ path: "/fx/boom", count: 1 }]);
      await sleep(TOLD_AGAIN_MS);
      await ctx.verify("the lone 5xx counts once", [tab.shows(/Paused · 1 new request · 1 in 5xx/)]);
      await tab.press("l");
      await ctx.verify("resumed, the page shows both", [tab.shows(/Traffic & errors\s+2\s/i, { timeoutMs: 20_000 })]);
    },
  },
  {
    id: "a-live-page-shows-a-lone-request",
    title: "a live Overview counts a request nothing follows, though its figures could not hold it yet when the page was told",
    entryPoint: "/modules/api/overview",
    async run(/** @type {Ctx} */ ctx) {
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openIdleOverview(ctx, tab);
      await traffic(ctx, "alone", [{ path: "/fx/ok", count: 1 }]);
      await ctx.verify("counted", [tab.shows(/Traffic & errors\s+1\s/i, { timeoutMs: 20_000 })]);
    },
  },
];
