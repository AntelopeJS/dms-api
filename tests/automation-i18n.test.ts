import type { JsonSchema } from "@antelopejs/interface-dms-automation";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { API_ACTIONS, API_DATA_NODES, API_TRIGGERS } from "@/automation";
import { MAX_MATCHES } from "@/automation/get-request-log";
import { MESSAGE_MAX_LENGTH } from "@/automation/outputs";
import { ROUTE_CALL_LIMITS } from "@/services/route-call";
import { localeMessages } from "./helpers/package";

const NAMESPACE = "$dms_api.automation.";
const LOCALES = ["en-GB", "fr-FR"] as const;

function readLocale(locale: string): Map<string, string> {
  return localeMessages(`api-${locale}.json`);
}

/** The message a `$`-prefixed translation key names. */
function lookup(
  messages: Map<string, string>,
  key: string,
): string | undefined {
  return messages.get(key.slice(1));
}

/** Every `title` and `description` of `schema` and of its nested properties, a property without a title included as undefined. */
function schemaTexts(
  where: string,
  schema: JsonSchema | undefined,
): { where: string; text: unknown }[] {
  if (!schema) return [];
  const own = ["title", "description"]
    .filter((key) => key in schema)
    .map((key) => ({ where: `${where}.${key}`, text: schema[key] }));
  const children = Object.entries(schema.properties ?? {}).flatMap(
    ([name, child]) => [
      ...(child.title === undefined
        ? [{ where: `${where}.${name}.title`, text: undefined }]
        : []),
      ...schemaTexts(`${where}.${name}`, child),
      ...schemaTexts(`${where}.${name}[]`, child.items),
    ],
  );
  return [...own, ...children];
}

const NODES = [
  ...API_TRIGGERS.map((node) => ({
    ...node,
    schemas: { config: node.configSchema, output: node.outputSchema },
  })),
  ...API_ACTIONS.map((node) => ({
    ...node,
    schemas: { input: node.inputSchema, output: node.outputSchema },
  })),
  ...API_DATA_NODES.map((node) => ({
    ...node,
    schemas: { input: node.inputSchema, output: node.outputSchema },
  })),
];

const keySchema = z.string().startsWith(NAMESPACE);

function isKey(text: unknown): text is string {
  return keySchema.safeParse(text).success;
}

const TEXTS = NODES.flatMap((node) => [
  { where: `${node.id}.name`, text: node.name },
  { where: `${node.id}.description`, text: node.description },
  ...Object.entries(node.schemas).flatMap(([side, schema]) =>
    schemaTexts(`${node.id}.${side}`, schema),
  ),
]);

const CATEGORY_TEXTS = API_DATA_NODES.map((node) => ({
  where: `${node.id}.category`,
  text: `${NAMESPACE}dataCategories.${node.category}`,
}));

describe("the automation node texts", () => {
  it("are translation keys, never literal text", () => {
    const literal = TEXTS.filter(({ text }) => !isKey(text)).map(
      ({ where }) => where,
    );
    expect(literal).toEqual([]);
  });

  it.each(LOCALES)("are all translated in %s", (locale) => {
    const messages = readLocale(locale);
    const missing = [...TEXTS, ...CATEGORY_TEXTS]
      .filter(({ text }) => isKey(text) && lookup(messages, text) === undefined)
      .map(({ text }) => text);
    expect(missing).toEqual([]);
  });

  it.each(LOCALES)("leave no $dms_api text of %s unused", (locale) => {
    const used = new Set(
      [...TEXTS, ...CATEGORY_TEXTS].flatMap(({ text }) =>
        isKey(text) ? [text.slice(1)] : [],
      ),
    );
    const unused = [...readLocale(locale).keys()].filter(
      (key) => key.startsWith("dms_api.") && !used.has(key),
    );
    expect(unused).toEqual([]);
  });

  it("state the limits the code enforces", () => {
    const messages = readLocale("en-GB");
    const text = (key: string) =>
      lookup(messages, `$dms_api.automation.${key}`);
    expect(text("callRoute.fields.body")).toContain(
      String(ROUTE_CALL_LIMITS.bodyBytes),
    );
    expect(text("callRoute.fields.includeBody")).toContain(
      String(ROUTE_CALL_LIMITS.responseChars),
    );
    expect(text("getRequestLog.fields.matches")).toContain(String(MAX_MATCHES));
    expect(text("shared.request.fields.errorMessage")).toContain(
      String(MESSAGE_MAX_LENGTH),
    );
  });
});
