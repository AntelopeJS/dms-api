import { expect, it } from 'vitest'
import { capturedSnippetRequest, toCurl } from '../app/utils/snippets'

it('asks for a captured path with brackets once, not once per number', () => {
  const curlOf = (rawPath: string) =>
    toCurl(
      capturedSnippetRequest({ method: 'GET', rawPath }, 'http://[::1]:3000'),
    )
  expect(curlOf('/x/[1-3]')).toContain('--globoff')
  expect(curlOf('/x/1')).not.toContain('--globoff')
})
