import { check, isOn, isText, list, mon, num, pick, same, saveSettings, settled, text, traffic, openPage } from "../../api.mjs";

/** @typedef {import("../../api.mjs").Ctx} Ctx */

/** The overview journeys about blocks and period. */
export const blocksAndPeriod = [
  {
    id: "the-blocks-rank-the-routes-by-what-is-wrong-with-them",
    tag: "@smoke",
    title: "Needs attention lists a failing, a slow and a noisy route with their facts, Slowest routes ranks by average latency, and the share, traffic and class blocks add up",
    entryPoint: "/modules/api/overview",
    async run(/** @type {Ctx} */ ctx) {
      await saveSettings(ctx, "slow from 50 ms", { requestSlownessThresholdMs: 50 });
      await traffic(ctx, "four routes", [{ path: "/fx/boom", count: 25 }, { path: "/fx/missing", count: 25 }, { path: "/fx/slow?ms=80", count: 25 }, { path: "/fx/ok", count: 30 }]);
      const classes = await settled(ctx, "classes", "/overview/classes", (body) => list(body, "items").reduce((sum, item) => sum + (num(item, "value") ?? 0), 0) === 105);
      const attention = await mon(ctx, "attention", "/overview/attention");
      const slowest = await mon(ctx, "slowest", "/overview/slowest");
      const share = await mon(ctx, "error share", "/overview/error-share");
      const trafficBlock = await mon(ctx, "traffic", "/overview/traffic");
      const items = list(attention.body, "items");
      const metaState = (/** @type {unknown} */ item) => {
        const meta = pick(item, "meta");
        return Array.isArray(meta) && isText(meta[0]) ? meta[0] : "";
      };
      const slowDetail = list(items[1], "meta")[0];
      const slowTimes = [num(slowDetail, "params", "p95", "params", "value", "value"), num(slowDetail, "params", "average", "params", "value", "value")];
      await ctx.verify("the API", [
        same("attention rows and states, most urgent first", items.map((item) => [text(item, "title"), metaState(item)]), [["GET /fx/boom", "$api.overview.attention.failing"], ["GET /fx/slow", "$api.overview.attention.slow"], ["GET /fx/missing", "$api.overview.attention.client_errors"]]),
        same("the failing route's facts", [num(list(items[0], "meta")[0], "params", "calls", "value"), num(list(items[0], "meta")[0], "params", "serverErrors", "value"), text(items[0], "detail", "params", "message"), num(items[0], "detail", "params", "count", "value")], [25, 25, "fixture boom: the invoice has no customer", 25]),
        check("the slow route's p95 and average are the 80 ms the handler waits", slowTimes.every((value) => value !== undefined && value >= 80 && value <= 95), slowTimes),
        same("the noisy route's client error rate", num(list(items[2], "meta")[0], "params", "rate", "value"), 1),
        same("the status classes (2xx, 4xx, 5xx)", list(classes.body, "items").map((item) => [text(item, "id"), num(item, "value"), Math.round((num(item, "description", "params", "share", "value") ?? 0) * 1000) / 10]), [["2xx", 55, 52.4], ["4xx", 25, 23.8], ["5xx", 25, 23.8]]),
        check("the error share is 50 of 105 calls", Math.abs((num(share.body, "value") ?? -1) - 47.6) < 0.1 || Math.abs((num(share.body, "value") ?? -1) - 0.476) < 0.001, num(share.body, "value")),
        same("the traffic block counts 105 calls", num(trafficBlock.body, "value"), 105),
        same("slowest routes start with the slowest", text(list(slowest.body, "items")[0], "id"), "GET /fx/slow"),
        same("slowest routes list the four routes", list(slowest.body, "items").map((item) => text(item, "id")).sort(), ["GET /fx/boom", "GET /fx/missing", "GET /fx/ok", "GET /fx/slow"]),
      ]);
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openPage(tab, "/modules/api/overview");
      await ctx.verify("the page", [
        tab.shows(/Needs attention\s+3/i),
        tab.shows(/GET \/fx\/boom\s+Failing · 100% server errors over \d+ min · 25 of 25 calls/),
        tab.shows(/500 “fixture boom: the invoice has no customer” × 25/),
        tab.shows(/GET \/fx\/slow\s+Slow · p95 \d+ ms · avg \d+ ms · 25 calls/),
        tab.shows(/GET \/fx\/missing\s+4xx rate · 100% client errors · 25 of 25 calls/),
        tab.shows(/404 “fixture not found” × 25/),
        tab.shows(/1 route failing\s+1 slow route \(≥ 50 ms\)/),
        tab.shows(/View 25 server errors/),
        tab.shows(/p95 \d+ ms · max \d+ ms · 25 calls/),
      ]);
      await tab.click({ role: "link", name: "GET /fx/boom Failing · 100% server errors over", exact: false });
      await ctx.verify("a row opens the logs on the route's 5xx", [tab.at(/\/modules\/api\/logs$/), check("the URL narrows to the route and the 5xx tab", /route=GET\+%2Ffx%2Fboom/.test(tab.page.url()) && /requests\.tab=5xx/.test(tab.page.url()), tab.page.url())]);
    },
  },
  {
    id: "the-period-and-the-comparison-are-kept-in-the-url-and-shared-by-the-pages",
    title: "the 1H, 24H, 7D and 30D presets and the No comparison choice set ?api.period and ?api.compare, drop the compared figures, and carry over to Request logs and Routes; ?live=0 opens a page paused",
    entryPoint: "/modules/api/overview?api.period=...",
    async run(/** @type {Ctx} */ ctx) {
      await traffic(ctx, "some traffic", [{ path: "/fx/ok", count: 5 }, { path: "/fx/boom", count: 2 }]);
      const compared = await settled(ctx, "traffic with the default comparison", "/overview/traffic?preset=last-24h&comparison=previous-period", (body) => num(body, "value") === 7);
      const alone = await mon(ctx, "traffic without comparison", "/overview/traffic?preset=last-24h&comparison=none");
      const seriesOf = (/** @type {unknown} */ body) => list(body, "series").map((entry) => text(entry, "name"));
      await ctx.verify("the API honours the comparison", [
        same("the comparison is named in the window", [pick(compared.body, "window", "comparison"), pick(alone.body, "window", "comparison")], ["previous-period", "none"]),
        same("the previous period is named, or none", [pick(compared.body, "window", "previous") !== null, pick(alone.body, "window", "previous")], [true, null]),
        same("No comparison draws none", seriesOf(alone.body).filter((name) => /compare/.test(name)), []),
        same("the total is the period's own", [num(compared.body, "value"), num(alone.body, "value")], [7, 7]),
      ]);
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openPage(tab, "/modules/api/overview");
      await ctx.verify("the default", [
        isOn(tab, { role: "radio", name: "Last 24 hours" }),
        tab.visible({ role: "button", name: /^Comparison: vs previous period/ }),
      ]);
      await tab.click({ role: "radio", name: "Last 7 days" });
      await ctx.verify("7D", [check("the URL names the period", /api\.period=last-7-days/.test(tab.page.url()), tab.page.url()), isOn(tab, { role: "radio", name: "Last 7 days" })]);
      await tab.click({ role: "radio", name: "Last hour" });
      await ctx.verify("1H", [check("the URL names the period", /api\.period=last-hour/.test(tab.page.url()), tab.page.url())]);
      await tab.click({ role: "radio", name: "Last 30 days" });
      await ctx.verify("30D", [check("the URL names the period", /api\.period=last-30-days/.test(tab.page.url()), tab.page.url())]);
      await tab.click({ role: "radio", name: "Last 24 hours" });
      await tab.click({ role: "button", name: /^Comparison:/ });
      await tab.click({ role: "menuitem", name: "No comparison" });
      await ctx.verify("No comparison", [
        check("the URL names it", /api\.compare=none/.test(tab.page.url()), tab.page.url()),
        tab.visible({ role: "button", name: /^Comparison: No comparison/ }),
      ]);
      await openPage(tab, "/modules/api/logs");
      await ctx.verify("the Request logs open on the last choice", [isOn(tab, { role: "radio", name: "Last 24 hours" })]);
      await openPage(tab, "/modules/api/overview");
      await tab.click({ role: "radio", name: "Last 7 days" });
      await openPage(tab, "/modules/api/routes");
      await ctx.verify("Routes open on the last choice", [isOn(tab, { role: "radio", name: "Last 7 days" })]);
      await openPage(tab, "/modules/api/overview?live=0");
      await ctx.verify("?live=0", [isOn(tab, { role: "button", name: "Pause" }), isOn(tab, { role: "button", name: "Live" }, false)]);
    },
  },
  {
    id: "the-module-path-redirects-to-the-overview",
    title: "opening /modules/api lands on /modules/api/overview, and the menu lists Overview, Request logs, Routes and API settings under Monitor, Explore and Configure",
    entryPoint: "/modules/api",
    async run(/** @type {Ctx} */ ctx) {
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openPage(tab, "/modules/api");
      await ctx.verify("the redirect", [
        tab.at(/^\/modules\/api\/overview$/),
        tab.visible({ role: "heading", name: "Overview", level: 1 }),
        tab.visible({ role: "link", name: "Overview", within: { role: "navigation" } }),
        tab.visible({ role: "link", name: "Request logs" }),
        tab.visible({ role: "link", name: "Routes" }),
        tab.visible({ role: "link", name: "API settings" }),
        tab.shows(/MONITOR\s+Overview\s+Request logs\s+EXPLORE\s+Routes\s+CONFIGURE\s+API settings/),
      ]);
    },
  },
];
