import { longInteger } from './format'
import { isString } from './guards'
import { parseRouteRef } from './http'
import { maskLinks, maskLinksWithin, percentDecoded } from './linkMasks'
import { isSecretName } from './secretNames'
import { fillPath, REDACTED } from './snippets'
import type { DraftRequest } from './testerHistory'
import type { KeyValue, TesterResult } from './testerRequest'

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

/** `value` masked when its name is a credential's, else with the links in it masked. */
function maskValue(name: string, value: string): string {
  return value && isSecretName(name) ? REDACTED : maskLinksWithin(value)
}

/** `rows` with the values named like a credential masked, and those of the links in the others. */
function maskRows(rows: KeyValue[]): KeyValue[] {
  return rows.map((row) => ({ ...row, value: maskValue(row.name, row.value) }))
}

/** {@link maskRows} on a record: path values, headers. */
function maskRecord(values: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      maskValue(name, value),
    ]),
  )
}

/** A name ends within this many characters before its `:` or `=`. */
const FIELD_NAME_MAX = 200
/** What a name does not hold: the last text between two of these is the name. */
const NAME_BOUNDARY = /["'{}[\],:=&?#;<>\n]/
/** What follows a `:` or a `=`: a mask, a quoted text, a list or an object to the end of the text, else the rest of the line. */
const FIELD_VALUE =
  /(\s*)(\[REDACTED\]|"(?:[^"\\]|\\[\s\S])*"?|'(?:[^'\\]|\\[\s\S])*'?|[[{][\s\S]*|[^&\r\n]*)/y
const XML_FIELD = /(<([\w:.-]{1,200})(?:\s[^<>]{0,200})?>)[^<]+/g

/**
 * `text` with the values named like a credential masked where it holds
 * `name=value` pairs, `"name": value` fields or `<name>value` elements: a
 * form, a JSON body with a typo or cut short, a link, XML.
 */
function maskFields(text: string): string {
  const separator = /[:=]/g
  const kept: string[] = []
  let from = 0
  while (separator.exec(text)) {
    const at = separator.lastIndex
    const before = text.slice(Math.max(from, at - FIELD_NAME_MAX), at - 1)
    const name = before
      .split(NAME_BOUNDARY)
      .filter((part) => part.trim())
      .at(-1)
    if (!name || !isSecretName(percentDecoded(name))) continue
    FIELD_VALUE.lastIndex = at
    const [whole = '', space = '', value = ''] = FIELD_VALUE.exec(text) ?? []
    if (!value) continue
    const quote = /^["']/.exec(value)?.[0] ?? ''
    kept.push(text.slice(from, at), space, quote, REDACTED, quote)
    from = at + whole.length
    separator.lastIndex = from
  }
  return maskLinks([...kept, text.slice(from)].join('')).replace(
    XML_FIELD,
    (element, tag: string, name: string) =>
      isSecretName(name) ? `${tag}${REDACTED}` : element,
  )
}

/** `text` with the values named like a credential masked: by key in JSON, by field in any other text. */
function maskText(text: string): string {
  let masks = 0
  try {
    const masked = JSON.parse(text, (key, value, context) => {
      const masked = isSecretName(key)
        ? REDACTED
        : isString(value)
          ? maskLinks(value)
          : value
      if (masked !== value) masks += 1
      const digits = longInteger(masked, context)
      return digits === undefined ? masked : JSON.rawJSON(digits)
    })
    const indent = text.includes('\n') ? 2 : undefined
    return masks ? JSON.stringify(masked, null, indent) : text
  } catch {
    return maskFields(text)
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
      const [name = '', ...value] = parameter.split('=')
      return value.length
        ? `${name}=${maskValue(percentDecoded(name), value.join('='))}`
        : parameter
    })
  return [filled, ...(query.length ? [parameters.join('&')] : [])].join('?')
}

interface SplitHeaders {
  kept: KeyValue[]
  removed: KeyValue[]
}

/** `headers` split into what may be stored and the credentials. */
export function splitSecrets(headers: KeyValue[]): SplitHeaders {
  return {
    kept: headers.filter((entry) => !isSecretName(entry.name)),
    removed: headers.filter((entry) => isSecretName(entry.name)),
  }
}

/** Whether `header` is a credential, or holds one in a link. */
export function holdsSecret({ name, value }: KeyValue): boolean {
  return isSecretName(name) || maskText(value) !== value
}

/** Headers without the credentials, and without those of the links the others hold. */
function maskHeaders(headers: Record<string, string>): Record<string, string> {
  return Object.fromEntries(
    Object.entries(headers).map(([name, value]) => [
      name,
      value && isSecretName(name) ? REDACTED : maskText(value),
    ]),
  )
}

/** `request` as the browser may store it. */
export function storedRequest(request: DraftRequest): DraftRequest {
  return {
    ...request,
    headers: splitSecrets(request.headers).kept.map((entry) => ({
      ...entry,
      value: maskText(entry.value),
    })),
    query: maskRows(request.query),
    form: maskRows(request.form),
    pathValues: maskRecord(request.pathValues),
    body: maskText(request.body),
  }
}

/** `result` as the browser may store it. */
export function storedResult(result: TesterResult): TesterResult {
  return {
    ...result,
    headers: maskHeaders(result.headers),
    body: maskText(result.body),
    ...(result.message && { message: maskLinks(result.message) }),
  }
}
