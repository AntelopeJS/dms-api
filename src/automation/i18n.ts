import type { JsonSchema } from "@antelopejs/interface-dms-automation";

/** The translation namespace of every dms-api automation node text. */
export const AUTOMATION_NAMESPACE = "$dms_api.automation";

/** The key of a node's `name` or `description`, or of any other text it owns. */
export function nodeText(node: string, text: string): string {
  return `${AUTOMATION_NAMESPACE}.${node}.${text}`;
}

/** The key of the hint (a field's description) a node gives one of its fields. */
export function fieldHint(node: string, field: string): string {
  return nodeText(node, `fields.${field}`);
}

/** The key of the title a node gives a field that does not take the shared one. */
export function fieldTitle(node: string, field: string): string {
  return nodeText(node, `titles.${field}`);
}

/** `properties`, each given the shared title of its name unless it sets its own. */
export function titledProperties(
  properties: Record<string, JsonSchema>,
): Record<string, JsonSchema> {
  return Object.fromEntries(
    Object.entries(properties).map(([name, schema]) => [
      name,
      { title: `${AUTOMATION_NAMESPACE}.fields.${name}`, ...schema },
    ]),
  );
}
