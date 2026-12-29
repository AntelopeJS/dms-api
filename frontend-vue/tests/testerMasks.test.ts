import { expect, it } from 'vitest'
import type { DraftRequest } from '../app/utils/testerHistory'
import { maskPath, storedRequest, storedResult } from '../app/utils/testerMasks'
import { REDACTED } from '../app/utils/snippets'
import type { TesterResult } from '../app/utils/testerRequest'

const request: DraftRequest = {
  bodyMode: 'text',
  body: '',
  form: [],
  headers: [],
  query: [],
  pathValues: {},
  useSession: true,
}

const result: TesterResult = {
  status: 200,
  durationMs: 12,
  headers: {},
  body: '',
  auth: 'manual',
  at: 1,
}

it.each([
  [
    'user=ann&password=s3cr3t,1 2&page=2',
    'user=ann&password=[REDACTED]&page=2',
  ],
  ['user%5Bpin%5D=s3cr3t&a=b', 'user%5Bpin%5D=[REDACTED]&a=b'],
  ['token[]=s3cr3t&a[]=b', 'token[]=[REDACTED]&a[]=b'],
  ['%70assword%=s3cr3t&100%=yes', '%70assword%=[REDACTED]&100%=yes'],
  ['{"password":"s3cr3t\\"s3cr3t","a":1,}', '{"password":"[REDACTED]","a":1,}'],
  [
    "{ user: 'ann', password: 's3cr3t' }",
    "{ user: 'ann', password: '[REDACTED]' }",
  ],
  [
    '{"note":"open, "password": "s3cr3t"}',
    '{"note":"open, "password": "[REDACTED]"}',
  ],
  ['{"a":1,"password":"s3cr', '{"a":1,"password":"[REDACTED]"'],
  [
    '{"a":1,"accessToken":["s3cr3t","s3cr3t",],}',
    '{"a":1,"accessToken":[REDACTED]',
  ],
  [
    '<u><name>ann</name><password>s3cr3t</password></u>',
    '<u><name>ann</name><password>[REDACTED]</password></u>',
  ],
])('masks the credentials of a body that is not JSON: %s', (body, stored) => {
  const masked = storedRequest({ ...request, body })
  expect(masked.body).toBe(stored)
  expect(storedRequest(masked).body).toBe(stored)
  expect(storedResult({ ...result, body }).body).toBe(stored)
})

it('masks the credentials in the link of a header', () => {
  const location = 'https://app/cb?access_token=s3cr3t&page=2'
  expect(storedResult({ ...result, headers: { location } }).headers).toEqual({
    location: 'https://app/cb?access_token=[REDACTED]&page=2',
  })
})

it.each([
  '{ "id": 12345678901234567890 }',
  'at 10:30, total=12; see https://example.com/a?page=2',
  '"',
])('leaves a body without credentials as it was typed: %s', (body) => {
  expect(storedRequest({ ...request, body }).body).toBe(body)
})

const LINK = '/login?next=%2Fcb%3Ftoken%3Ds3cr3t&page=2'
const MASKED = '/login?next=%2Fcb%3Ftoken%3D[REDACTED]&page=2'
const linkRows = (value: string) => [{ name: 'back', value }]

it('masks the credentials of a link inside a link, wherever the call holds it', () => {
  const holding = (link: string): DraftRequest => ({
    ...request,
    body: JSON.stringify({ back: link, note: `see ${link} today` }),
    form: linkRows(link),
    headers: linkRows(link),
    query: linkRows(link),
    pathValues: { back: link },
  })
  expect(storedRequest(holding(LINK))).toEqual(holding(MASKED))
  expect(
    storedResult({ ...result, body: LINK, headers: { location: LINK } }),
  ).toEqual({ ...result, body: MASKED, headers: { location: MASKED } })
  expect(maskPath('GET /login', LINK, {})).toBe(MASKED)
  expect(maskPath('GET /login', '/login?next=/cb?token=s3%26cr3t', {})).toBe(
    '/login?next=/cb?token=[REDACTED]',
  )
})

it('masks a link inside a link in a form typed as text, whose first field it is', () => {
  const body = 'next=%2Fcb%3Ftoken%3Ds3cr3t&share=100%&q=a%2Bb+c'
  expect(storedRequest({ ...request, body }).body).toBe(
    'next=%2Fcb%3Ftoken%3D[REDACTED]&share=100%&q=a%2Bb+c',
  )
})

it('masks a whole link encoded, the password of a link and the message of a failed call', () => {
  const encoded = encodeURIComponent(`https://a.b${LINK}`)
  const masked = encoded.replace('s3cr3t', REDACTED)
  const sent =
    'fetch https://ann:s3cr3t@a.b/x?token=s3cr3t&page=2 for https://s3cr3t@a.b failed'
  const stored = `fetch https://ann:${REDACTED}@a.b/x?token=${REDACTED}&page=2 for https://${REDACTED}@a.b failed`
  const holding = (link: string, message: string): TesterResult => ({
    ...result,
    body: JSON.stringify({ link, message }),
    headers: { 'x-link': link, 'x-message': message },
    message,
  })
  expect(storedResult(holding(encoded, sent))).toEqual(holding(masked, stored))
  expect(storedRequest({ ...request, body: `${encoded}\n${sent}` }).body).toBe(
    `${masked}\n${stored}`,
  )
})

it('masks whole a value that holds links without end, in a bounded time', () => {
  const started = process.cpuUsage()
  const masked = storedRequest({
    ...request,
    query: linkRows('?a='.repeat(300_000)),
    form: linkRows(`%${'25'.repeat(450_000)}3Ftoken=s3cr3t`),
  })
  expect(masked.query[0]?.value).toMatch(/^(\?a=){1,8}\[REDACTED\]$/)
  expect(masked.form).toEqual(linkRows('[REDACTED]'))
  const { user, system } = process.cpuUsage(started)
  expect((user + system) / 1000).toBeLessThan(2_000)
})
