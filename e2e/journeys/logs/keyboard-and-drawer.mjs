import { check, list, mon, num, same, settled, text, traffic, raw, openPage } from "../../api.mjs";

/** @typedef {import("../../api.mjs").Ctx} Ctx */
/** @typedef {import("../../api.mjs").Tab} Tab */

const SEARCH = { role: "textbox", name: "Path, request ID, error…" };

/**
 * Lets the page read the clipboard the way a user's own browser does once they allowed it.
 *
 * @param {Tab} tab The tab
 * @returns {Promise<void>}
 */
async function allowClipboard(tab) {
  await tab.page.context().grantPermissions(["clipboard-read", "clipboard-write"], { origin: new URL(tab.page.url()).origin });
}

/**
 * @param {Tab} tab The tab
 * @returns {Promise<string>} What the clipboard holds
 */
function clipboardText(tab) {
  return tab.page.evaluate(() => navigator.clipboard.readText());
}

/**
 * @param {Tab} tab The tab
 * @returns {Promise<string>} The placeholder of the focused field, or the empty string when no field has the focus
 */
function focusedField(tab) {
  return tab.page.evaluate(() => (document.activeElement instanceof HTMLInputElement ? document.activeElement.placeholder : ""));
}

/** The logs journeys about the keyboard and the clipboard. */
export const keyboardAndDrawer = [
  {
    id: "slash-opens-the-request-search-and-question-mark-lists-the-shortcuts",
    title: "the slash key focuses the search of the Request logs and what is typed narrows the table; the Keyboard shortcuts button opens the list of the page's shortcuts, which Escape closes",
    entryPoint: "/modules/api/logs",
    async run(/** @type {Ctx} */ ctx) {
      await traffic(ctx, "two paths", [{ path: "/fx/ok", count: 2 }, { path: "/fx/missing", count: 1 }]);
      await settled(ctx, "the logs hold 3", "/logs", (body) => num(body, "total") === 3);
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openPage(tab, "/modules/api/logs");
      await ctx.verify("before any key", [tab.visible({ role: "button", name: "All 3" }), tab.visible({ role: "dialog", name: "Keyboard shortcuts" }, { hidden: true, timeoutMs: 1500 })]);
      await tab.click({ role: "button", name: "Keyboard shortcuts" });
      await ctx.verify("the shortcuts button", [
        tab.visible({ role: "dialog", name: "Keyboard shortcuts" }),
        tab.shows(/Search the requests/),
        tab.shows(/Next \/ previous request in the panel/),
        tab.shows(/Close the panel/),
        tab.shows(/Live or Pause for the whole page/),
        tab.shows(/Show these shortcuts/),
      ]);
      await tab.press("Escape");
      await ctx.verify("Escape", [tab.visible({ role: "dialog", name: "Keyboard shortcuts" }, { hidden: true, timeoutMs: 4000 })]);
      await ctx.verify("the search has no focus yet", [same("the focused field", await focusedField(tab), "")]);
      await tab.press("/");
      await ctx.verify("the slash key", [tab.visible(SEARCH), same("the focused field", await focusedField(tab), "Path, request ID, error…")]);
      await tab.page.keyboard.type("missing");
      await ctx.verify("typing without a click", [
        same("the search holds what was typed", await tab.value(SEARCH), "missing"),
        tab.shows(/\/fx\/missing/),
        tab.shows(/\/fx\/ok/, { not: true, timeoutMs: 4000 }),
      ]);
    },
  },
  {
    id: "copy-curl-copies-the-open-request-as-a-command",
    title: "Copy cURL in the request drawer puts the open request on the clipboard as a curl command naming its method, its path with the query, its content type and body and the API origin, and says so in a toast",
    entryPoint: "/modules/api/logs?record=<id>",
    async run(/** @type {Ctx} */ ctx) {
      await raw(ctx, "a call with a query, a header and a body", { method: "POST", path: "/fx/orders/shop1/lines?limit=5", headers: { "content-type": "application/json", "x-tenant": "t1" }, body: JSON.stringify({ sku: "A1", quantity: 2 }) });
      const logs = await settled(ctx, "the call is logged", "/logs", (body) => num(body, "total") === 1);
      const detail = await mon(ctx, "the request in full", `/logs/${text(list(logs.body, "results")[0], "_id")}`);
      const origin = text(detail.body, "apiOrigin");
      await ctx.verify("the origin the console writes", [check("it is the API's or the dashboard's", origin === ctx.state.apiUrl || origin === ctx.state.webUrl, origin)]);
      const tab = await ctx.tab("admin");
      await tab.signIn("admin");
      await openPage(tab, "/modules/api/logs");
      await allowClipboard(tab);
      await tab.click({ role: "button", name: "Open request", nth: 0 });
      await tab.click({ role: "button", name: "Copy cURL" });
      const copied = await clipboardText(tab);
      await ctx.verify("the clipboard", [
        check("it is a curl command", /^curl\b/.test(copied), copied),
        check("it names the method", /-X POST\b/.test(copied), copied),
        check("it names the API origin and the path with its query", copied.includes(`${origin}/fx/orders/shop1/lines?limit=5`), copied),
        check("it carries the captured content type", /-H 'content-type: application\/json'/i.test(copied), copied),
        check("it carries the captured body", copied.includes(JSON.stringify({ sku: "A1", quantity: 2 })), copied),
        tab.shows(/cURL copied/),
      ]);
    },
  },
];
