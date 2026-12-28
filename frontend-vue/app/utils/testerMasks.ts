import { longInteger } from './format'
import { parseRouteRef } from './http'
import { isSecretName } from './secretNames'
import { fillPath, REDACTED } from './snippets'
import type { KeyValue } from './testerRequest'

const literal = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A masked value as the capture writes it, raw or URL-encoded. */
const MASK = `${literal(REDACTED)}|${literal(encodeURIComponent(REDACTED))}`
const REDACTED_PATTERN = new RegExp(MASK, 'gi')
const JSON_FIELD = new RegExp(
  `"([^"\\\\]+)"\\s*:\\s*"${literal(REDACTED)}"`,
  'g',
)
const FORM_FIELD = new RegExp(`(?:^|&)([^&=\\s]+)=(?:${MASK})`, 'gi')

/** How many masked values `text` still holds, raw or URL-encoded. */
export function countRedacted(text: string | undefined): number {
  return text ? (text.match(REDACTED_PATTERN) ?? []).length : 0
}

export function hasRedacted(text: string | undefined): boolean {
  return countRedacted(text) > 0
}

/** Names of the masked fields of a JSON or form body, for the warning. */
export function redactedFields(text: string): string[] {
  const names = new Set<string>()
  for (const match of text.matchAll(JSON_FIELD)) names.add(match[1])
  for (const match of text.matchAll(FORM_FIELD)) {
    try {
      names.add(decodeURIComponent(match[1].replace(/\+/g, ' ')))
    } catch {
      names.add(match[1])
    }
  }
  return [...names]
}

/** `rows` with the values named like a credential masked. */
export function maskRows(rows: KeyValue[]): KeyValue[] {
  return rows.map((row) =>
    row.value && isSecretName(row.name) ? { ...row, value: REDACTED } : row,
  )
}

/** {@link maskRows} on a record: path values, headers. */
export function maskRecord(
  values: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      value && isSecretName(name) ? REDACTED : value,
    ]),
  )
}

/** `text` with the values of a JSON body masked by key; any other text as it is. */
export function maskJson(text: string): string {
  let masks = 0
  try {
    const masked = JSON.parse(text, (key, value, context) => {
      if (isSecretName(key)) {
        masks += 1
        return REDACTED
      }
      const digits = longInteger(value, context)
      return digits === undefined ? value : JSON.rawJSON(digits)
    })
    const indent = text.includes('\n') ? 2 : undefined
    return masks ? JSON.stringify(masked, null, indent) : text
  } catch {
    return text
  }
}

/** A path sent to `route`, query included, with the same values masked. */
export function maskPath(
  route: string,
  path: string,
  pathValues: Record<string, string>,
): string {
  const [sent = '', ...query] = path.split('?')
  const filled = fillPath(
    parseRouteRef(route)?.path ?? sent,
    maskRecord(pathValues),
  ).replaceAll(encodeURIComponent(REDACTED), REDACTED)
  const parameters = query
    .join('?')
    .split('&')
    .map((parameter) => {
      const [name = ''] = parameter.split('=', 1)
      return parameter.includes('=') && isSecretName(decodedName(name))
        ? `${name}=${REDACTED}`
        : parameter
    })
  return [filled, ...(query.length ? [parameters.join('&')] : [])].join('?')
}

function decodedName(name: string): string {
  try {
    return decodeURIComponent(name.replace(/\+/g, ' '))
  } catch {
    return name
  }
}
