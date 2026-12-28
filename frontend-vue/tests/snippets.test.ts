import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  capturedSnippetRequest,
  fillPath,
  routeSnippetRequest,
  toCurl,
  toFetch,
  withQuery,
} from '../app/utils/snippets'
import { copyText } from '../app/utils/clipboard'
import { closestMatch } from '../app/utils/search'
import {
  cachedDateFormat,
  formatClock,
  formatMs,
  prettyBody,
} from '../app/utils/format'

describe('snippets', () => {
  const request = {
    method: 'post',
    path: '/api/orders',
    origin: 'https://api.acme.test',
    headers: { 'content-type': 'application/json' },
    body: `{"note":"it's"}`,
  }

  it('writes a cURL command that survives quotes', () => {
    expect(toCurl(request)).toBe(
      [
        "curl -X POST 'https://api.acme.test/api/orders'",
        "  -H 'content-type: application/json'",
        `  --data-raw '{"note":"it'\\''s"}'`,
      ].join(' \\\n'),
    )
  })

  it('asks for the headers alone of a HEAD, whose body curl would wait for', () => {
    expect(
      toCurl({
        method: 'HEAD',
        path: '/api/orders',
        origin: 'http://api.test',
      }),
    ).toBe("curl -I 'http://api.test/api/orders'")
  })

  it('sends a text body that starts with @, which -d reads as a file name', () => {
    expect(toCurl({ ...request, headers: {}, body: '@notes.txt' })).toContain(
      "  --data-raw '@notes.txt'",
    )
  })

  it('sends an empty header, which curl drops when written with a colon', () => {
    const headers = { 'x-empty': '', 'x-env': 'qa' }
    const curl = toCurl({ ...request, headers })
    expect(curl).toContain("  -H 'x-empty;'")
    expect(curl).toContain("  -H 'x-env: qa'")
  })

  it('writes a fetch call', () => {
    expect(toFetch(request)).toBe(
      [
        'await fetch("https://api.acme.test/api/orders", {',
        '  method: "POST",',
        '  headers: {',
        '    "content-type": "application/json",',
        '  },',
        `  body: JSON.stringify({"note":"it's"}),`,
        '})',
      ].join('\n'),
    )
  })

  it.each([
    ['{"id":12345678901234567890}', '\'{"id":12345678901234567890}\''],
    [
      '{"ids":[-9007199254740993,7],"pin":"[REDACTED]"}',
      `'{"ids":[-9007199254740993,7],"pin":"'"$PIN"'"}'`,
    ],
  ])('keeps the digits of the integers of %s', (body, sent) => {
    expect(toCurl({ ...request, body })).toContain(`  --data-raw ${sent}`)
    expect(
      toFetch({ ...request, body }),
      'As text: a JavaScript number would round them.',
    ).toMatch(/ body: ["`]\{.*(4567890|4740993)/)
  })

  it('says where the API and the token come from when it cannot fill them', () => {
    const curl = toCurl({
      method: 'GET',
      path: '/api/customers/:id',
      origin: null,
      session: true,
    })
    expect(curl).toContain('# API_URL: the public URL of the API')
    expect(curl).toContain('# TOKEN: a DMS access token')
    expect(curl).toContain(
      `#   TOKEN=$(curl -s -X POST "$API_URL/api/auth/login"`,
    )
    expect(curl).toContain('# ID: value of the path parameter :id')
    expect(curl).toContain(`curl -X GET "$API_URL/api/customers/$ID" \\`)
    expect(curl).toContain(`  -H "authorization: Bearer $TOKEN"`)
  })

  it('fills the path and the query of the last successful call', () => {
    const curl = toCurl(
      routeSnippetRequest(
        {
          method: 'GET',
          path: '/api/customers/:id',
          requiresAuth: false,
          contract: {
            exampleBody: null,
            examplePath: { id: 'C-00988' },
            exampleQuery: { expand: ['orders', 'notes'] },
          },
        },
        'http://127.0.0.1:5011',
        false,
      ),
    )
    expect(curl).toBe(
      "curl -X GET 'http://127.0.0.1:5011/api/customers/C-00988?expand=orders&expand=notes'",
    )
  })
})

describe('masked values in snippets', () => {
  it('turns masked values into variables, never sends [REDACTED]', () => {
    const snippet = capturedSnippetRequest(
      {
        method: 'POST',
        rawPath: '/api/login',
        query: { token: '[REDACTED]', page: '2' },
        requestHeaders: {
          host: '127.0.0.1:5011',
          'content-length': '42',
          'accept-encoding': 'gzip, deflate',
          'x-api-key': '[REDACTED]',
        },
        requestBody:
          '{"email":"a@b.c","password":"[REDACTED]","payment":{"apiKey":"[REDACTED]"}}',
      },
      'http://127.0.0.1:5011',
    )
    const curl = toCurl(snippet)
    const command = curl
      .split('\n')
      .filter((line) => !line.startsWith('#'))
      .join('\n')
    expect(command).not.toMatch(/REDACTED/)
    expect(curl).toContain(
      '# TOKEN: query parameter token, masked as [REDACTED]',
    )
    expect(curl).toContain('# X_API_KEY: header x-api-key, masked')
    expect(curl).toContain('# PASSWORD: body field password, masked')
    expect(curl).toContain('# API_KEY: body field apiKey, masked')
    expect(curl).toContain(
      `curl -X POST "http://127.0.0.1:5011/api/login?token=$TOKEN&page=2" \\`,
    )
    expect(curl).toContain('  --compressed \\')
    expect(curl).not.toContain('accept-encoding')
    expect(curl).not.toContain('host:')
    expect(curl).toContain(`  -H "x-api-key: $X_API_KEY"`)
    expect(curl).toContain(
      `  --data-raw '{"email":"a@b.c","password":"'"$PASSWORD"'","payment":{"apiKey":"'"$API_KEY"'"}}'`,
    )
    const fetch = toFetch(snippet)
    expect(fetch).toContain("const PASSWORD = '' // body field password")
    expect(fetch).toContain(
      'body: JSON.stringify({"email":"a@b.c","password":PASSWORD,"payment":{"apiKey":API_KEY}}),',
    )
    expect(fetch).toContain(
      'await fetch(`http://127.0.0.1:5011/api/login?token=${TOKEN}&page=2`, {',
    )
  })

  it('names masked form values and warns about a truncated body', () => {
    const curl = toCurl(
      capturedSnippetRequest(
        {
          method: 'POST',
          rawPath: '/login',
          requestBody: 'user=ann&password=%5BREDACTED%5D',
          requestBodyTruncated: true,
        },
        'http://api.test',
      ),
    )
    expect(curl).toContain('# PASSWORD: body value, masked')
    expect(curl).toContain('# Warning: the body was truncated when captured')
    expect(curl).toContain(`  --data-raw "user=ann&password=$PASSWORD"`)
  })

  it('says the body was not captured instead of sending none silently', () => {
    const omitted = (method: string, reason: string | null) =>
      toCurl(
        capturedSnippetRequest(
          {
            method,
            rawPath: '/api/orders',
            requestHeaders: { 'content-type': 'application/json' },
            requestBodyOmitted: reason,
          },
          'http://api.test',
        ),
      )
    const curl = omitted('POST', 'malformed')
    expect(curl).toContain(
      '# Warning: the body was not captured (its JSON was invalid): add it before running',
    )
    expect(curl).not.toContain(' --data-raw ')
    expect(omitted('POST', 'not-json')).toContain(
      '(only JSON bodies are captured)',
    )
    expect(omitted('POST', 'empty')).not.toContain('Warning')
    expect(omitted('GET', 'not-read')).not.toContain('Warning')
    expect(
      toFetch(
        capturedSnippetRequest(
          { method: 'PUT', rawPath: '/a', requestBodyOmitted: 'too-large' },
          'http://api.test',
        ),
      ),
    ).toContain(
      '// Warning: the body was not captured (it was larger than the maximum body size)',
    )
  })
})

describe('variables of a path in snippets', () => {
  it('turns the masked values of a path into variables', () => {
    const captured = toCurl(
      capturedSnippetRequest(
        { method: 'GET', rawPath: '/reset/[REDACTED]/caf%C3%A9' },
        'http://api.test',
      ),
    )
    expect(captured).toBe(
      [
        '# PATH_VALUE: value in the path, masked as [REDACTED] when the request was captured',
        `curl -X GET "http://api.test/reset/$PATH_VALUE/caf%C3%A9"`,
      ].join('\n'),
    )
    const route = {
      method: 'GET',
      path: '/reset/:token',
      requiresAuth: false,
      contract: { exampleBody: null, examplePath: { token: '[REDACTED]' } },
    }
    const example = routeSnippetRequest(route, 'http://api.test', false)
    expect(toCurl(example)).toBe(
      [
        '# TOKEN: path parameter :token, masked as [REDACTED] when the request was captured',
        `curl -X GET "http://api.test/reset/$TOKEN"`,
      ].join('\n'),
    )
    expect(toFetch(example)).toContain('fetch(`http://api.test/reset/${TOKEN}`')
  })

  it.each([
    ['user', 'USER_VALUE'],
    ['uid', 'UID_VALUE'],
    ['path', 'PATH_VALUE'],
    ['id', 'ID'],
    ['orderId', 'ORDER_ID'],
  ])(
    'names the parameter :%s $%s, never a variable the shell already sets',
    (parameter, variable) => {
      const path = `/files/:${parameter}`
      expect(toCurl({ method: 'GET', path, origin: 'http://api.test' })).toBe(
        [
          `# ${variable}: value of the path parameter :${parameter}`,
          `curl -X GET "http://api.test/files/$${variable}"`,
        ].join('\n'),
      )
    },
  )
})

describe('text of the request in snippets', () => {
  it('keeps each key on one line of the comments, quoted unless plain', () => {
    const snippet = capturedSnippetRequest(
      {
        method: 'POST',
        rawPath: '/api/orders',
        query: {
          'token\r\none': '[REDACTED]',
          'token $(two)': '[REDACTED]',
          'card[number]': '[REDACTED]',
        },
        requestHeaders: { 'x-token`three`': '[REDACTED]' },
        requestBody: JSON.stringify({
          "token'\u2028;four": '[REDACTED]',
          'note\u2029|five': 'paid with [REDACTED]',
        }),
      },
      'http://api.test',
    )
    const masked = 'masked as [REDACTED] when the request was captured'
    const notes = [
      ['TOKEN_ONE', `query parameter token  one, ${masked}`],
      ['TOKEN_TWO', `query parameter 'token $(two)', ${masked}`],
      ['CARD_NUMBER', `query parameter card[number], ${masked}`],
      ['X_TOKEN_THREE', `header 'x-token\`three\`', ${masked}`],
      ['TOKEN_FOUR', `body field 'token'\\'' ;four', ${masked}`],
      [
        'CARD_NUMBER_2',
        `a card number in the text of body field 'note |five', ${masked}`,
      ],
    ]
    const before = (text: string, call: string) =>
      text.slice(0, text.indexOf(call)).split(/[\r\n\u2028\u2029]/)
    expect(before(toCurl(snippet), 'curl -X POST ')).toEqual([
      ...notes.map(([name, note]) => `# ${name}: ${note}`),
      '',
    ])
    expect(before(toFetch(snippet), 'await fetch(')).toEqual([
      ...notes.map(([name, note]) => `const ${name} = '' // ${note}`),
      '',
    ])
  })

  it('sends private-use characters of a body as they are', () => {
    const key = '\uE0000\uE001'
    const text = '\uE0020\uE003 one'
    const snippet = capturedSnippetRequest(
      {
        method: 'POST',
        rawPath: '/api/orders',
        requestBody: `{"password":"[REDACTED]","${key}":"${key}","icon":"${text}"}`,
      },
      'http://api.test',
    )
    expect(toFetch(snippet)).toContain(
      `body: JSON.stringify({"password":PASSWORD,"${key}":"${key}","icon":"${text}"}),`,
    )
    expect(toCurl(snippet)).toContain(
      `  --data-raw '{"password":"'"$PASSWORD"'","${key}":"${key}","icon":"${text}"}'`,
    )
  })
})

describe('control characters of the request in snippets', () => {
  const snippet = capturedSnippetRequest(
    {
      method: 'POST',
      rawPath: '/api/orders',
      requestHeaders: { 'user-agent': 'a\tb', 'x-note': 'c\t[REDACTED]' },
      requestBody: '{"note":"\x7Fd"}',
    },
    'http://api.test',
  )

  it('spells them out, since a terminal takes them as keystrokes', () => {
    const curl = toCurl(snippet)
    expect(curl).toContain(`  -H 'user-agent: a'$'\\x09''b'`)
    expect(curl).toContain(`  -H 'x-note: ''c'$'\\x09'''"$X_NOTE"`)
    expect(curl).toContain(`  --data-raw '{"note":"'$'\\x7f''d"}'`)
    expect(toFetch(snippet)).toContain(
      'body: JSON.stringify({"note":"\\x7fd"}),',
    )
  })

  it('leaves the line breaks and the indentation of a typed body', () => {
    const body = '{\n\t"note": {\n\t\t"a": 1\n\t}\n}'
    expect(toCurl({ ...snippet, body })).toContain(`  --data-raw '${body}'`)
  })
})

describe('snippets of a route and a text', () => {
  it('turns a card number masked in a text into a variable of its own', () => {
    const snippet = capturedSnippetRequest(
      {
        method: 'POST',
        rawPath: '/api/orders',
        requestBody:
          '{"note":"paid with [REDACTED] thanks","cardNumber":"[REDACTED]"}',
      },
      'http://api.test',
    )
    const curl = toCurl(snippet)
    expect(curl).toContain(
      '# CARD_NUMBER: a card number in the text of body field note, masked as [REDACTED]',
    )
    expect(curl).toContain('# CARD_NUMBER_2: body field cardNumber, masked')
    expect(curl).toContain(
      `  --data-raw '{"note":"paid with '"$CARD_NUMBER"' thanks","cardNumber":"'"$CARD_NUMBER_2"'"}'`,
    )
    expect(toFetch(snippet)).toContain(
      'body: `{"note":"paid with ${CARD_NUMBER} thanks","cardNumber":"${CARD_NUMBER_2}"}`,',
    )
  })

  it('makes up no body for a route whose calls showed none', () => {
    const curl = toCurl(
      routeSnippetRequest(
        {
          method: 'DELETE',
          path: '/api/orders/:id',
          requiresAuth: false,
          contract: { exampleBody: null, examplePath: { id: '10431' } },
        },
        'http://127.0.0.1:5011',
        true,
      ),
    )
    expect(curl).toBe("curl -X DELETE 'http://127.0.0.1:5011/api/orders/10431'")
    const seen = toCurl(
      routeSnippetRequest(
        {
          method: 'POST',
          path: '/api/orders',
          requiresAuth: false,
          contract: { exampleBody: { customerId: 'C-1' } },
        },
        'http://127.0.0.1:5011',
        true,
      ),
    )
    expect(seen).toContain("  -H 'content-type: application/json'")
    expect(seen).toContain(`  --data-raw '{"customerId":"C-1"}'`)
  })

  it('writes the path value of the last call as it was requested, encoded once', () => {
    const curl = toCurl(
      routeSnippetRequest(
        {
          method: 'GET',
          path: '/api/orders/:id',
          requiresAuth: false,
          contract: {
            exampleBody: null,
            examplePath: { id: 'commande-%C3%A9%2F1' },
          },
        },
        'http://127.0.0.1:5011',
        false,
      ),
    )
    expect(curl).toBe(
      "curl -X GET 'http://127.0.0.1:5011/api/orders/commande-%C3%A9%2F1'",
    )
  })

  it('fills a parameter that is a part of a segment, or several of them', () => {
    const curlOf = (path: string, pathParams: Record<string, string>) =>
      toCurl({ method: 'GET', origin: 'https://a.test', path, pathParams })
    expect(curlOf('/files/::rest', { rest: 'a/b.txt' })).toContain(
      'https://a.test/files/a/b.txt',
    )
    expect(curlOf('/files/:name.pdf', { name: 'may' })).toContain(
      'https://a.test/files/may.pdf',
    )
    expect(curlOf('/files/::rest', {})).toContain('https://a.test/files/$REST')
  })

  it('leaves a colon in the path of a captured request as it was sent', () => {
    expect(
      toCurl({ method: 'GET', origin: 'https://a.test', path: '/jobs/7:run' }),
    ).toContain('https://a.test/jobs/7:run')
  })

  it('fills path params and leaves the empty ones visible', () => {
    expect(fillPath('/api/orders/:id/lines/:line', { id: 'A 1' })).toBe(
      '/api/orders/A%201/lines/:line',
    )
    expect(fillPath('/files/::rest', { rest: 'a b/c.txt' })).toBe(
      '/files/a%20b/c.txt',
    )
    expect(fillPath('/files/:name.pdf', { name: 'may/june' })).toBe(
      '/files/may%2Fjune.pdf',
    )
    expect(withQuery('/api/orders', { page: '2', empty: '' })).toBe(
      '/api/orders?page=2',
    )
  })
})

describe('copyText', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('says it failed on a page served over HTTP, which has no clipboard', async () => {
    vi.stubGlobal('navigator', {})
    expect(await copyText('curl')).toBe(false)
  })

  it('says whether the browser took the text', async () => {
    const writeText = vi.fn().mockResolvedValueOnce(undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    expect(await copyText('curl')).toBe(true)
    expect(writeText).toHaveBeenCalledWith('curl')
    writeText.mockRejectedValueOnce(new Error('denied'))
    expect(await copyText('curl')).toBe(false)
  })
})

describe('closestMatch', () => {
  it('finds the route a typo meant', () => {
    expect(
      closestMatch('refnd', ['/api/orders/:id/refund', '/api/customers']),
    ).toBe('/api/orders/:id/refund')
    expect(closestMatch('zzzzzz', ['/api/orders'])).toBeNull()
  })
})

describe('format', () => {
  it('writes durations and times of requests', () => {
    expect(formatMs(48, 'en')).toBe('48 ms')
    expect(formatMs(12_400, 'en')).toBe('12.4 s')
    const now = new Date('2026-10-07T14:31:58.412')
    const en = cachedDateFormat(
      (options) => new Intl.DateTimeFormat('en-GB', options),
    )
    expect(formatClock(now, en, true, now)).toBe('14:31:58.412')
    expect(formatClock(new Date('2026-09-28T14:31:58'), en, false, now)).toBe(
      '28 Sept, 14:31:58',
    )
  })

  it('pretty-prints JSON bodies only', () => {
    expect(prettyBody('{"a":1}')).toEqual({
      text: '{\n  "a": 1\n}',
      json: true,
    })
    expect(prettyBody('plain')).toEqual({ text: 'plain', json: false })
  })
})
