import { isSecretName } from './secretNames'
import { REDACTED } from './snippets'

/**
 * A `name=value` of the query or the fragment of a link, or the percent-encoded
 * end of a word, its `https` included, which may be an encoded link.
 */
const LINK_PART =
  /([?&#])([^?&#=\s]+)=([^&#\s"<>]+)|(?:https?)?%[^?&#=\s"<>]*/gi
/**
 * The user name of an http link that has no password, where an access token
 * goes: `https://token@`, `https://token:@`, `https://token:x-oauth-basic@`.
 */
const LINK_USER = /(https?:\/\/)[^\s/?#@:"<>&,']+(?::(?:x-oauth-basic)?)?@/gi
/** From the scheme of a link to its password: `://user:password@`. A port before a `&` is none. */
const LINK_PASSWORD = /(:\/\/[^\s/?#@:"<>]*):(?!\d{1,5}&)[^\s/?#"<>]+@/g
/**
 * What the value of a parameter is made of: a parameter of a link it holds, or
 * text. The value is known to be whole, so a space does not end it.
 */
const VALUE_PART = /([?&#])([^?&#=]+)=([^&#]+)|[^?&#]+/g

/**
 * How many times a value is decoded or entered to look for the links in it,
 * as the capture does: a value that goes on past it is masked whole.
 */
const MAX_LINK_STEPS = 8

/** `text` percent-decoded as a server reads it: a malformed escape stays as it is, and so does a `+`. */
export function percentDecoded(text: string): string {
  if (!text.includes('%')) return text
  const escaped = text.replace(/[+&]/g, encodeURIComponent)
  return new URLSearchParams(`text=${escaped}`).get('text') ?? text
}

/** `text` percent-encoded, but for the {@link REDACTED} in it. */
function percentEncoded(text: string): string {
  return text.split(REDACTED).map(encodeURIComponent).join(REDACTED)
}

function maskUserInfo(text: string): string {
  return text
    .replace(LINK_USER, `$1${REDACTED}@`)
    .replace(LINK_PASSWORD, `$1:${REDACTED}@`)
}

function maskParameter(name: string, value: string, steps: number): string {
  return isSecretName(percentDecoded(name))
    ? REDACTED
    : maskLinksWithin(value, steps)
}

/** The `value` of a parameter, encoded or not, with the credentials of the links it holds masked. */
export function maskLinksWithin(value: string, steps = 0): string {
  if (!/[?&#%]/.test(value)) return maskUserInfo(value)
  if (steps === MAX_LINK_STEPS) return REDACTED
  return maskUserInfo(value).replace(
    VALUE_PART,
    (part: string, mark?: string, name?: string, inner?: string) => {
      if (mark && name && inner)
        return `${mark}${name}=${maskParameter(name, inner, steps + 1)}`
      const decoded = percentDecoded(part)
      if (decoded === part) return part
      const masked = maskLinksWithin(decoded, steps + 1)
      return masked === decoded ? part : percentEncoded(masked)
    },
  )
}

/** `text` with the credentials of the links in it masked. */
export function maskLinks(text: string): string {
  return maskUserInfo(text).replace(
    LINK_PART,
    (part: string, mark?: string, name?: string, value?: string) =>
      mark && name && value
        ? `${mark}${name}=${maskParameter(name, value, 0)}`
        : maskLinksWithin(part),
  )
}
