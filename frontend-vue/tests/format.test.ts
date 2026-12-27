import { describe, expect, it } from 'vitest'
import {
  cachedDateFormat,
  type DateFormat,
  durationParts,
  formatDecimal,
  formatClock,
  formatCompactCount,
  formatFullDateTime,
  formatMs,
  formatPercent,
  formatRelativeDay,
  formatThreshold,
  readExactJson,
  prettyBody,
  spanPart,
  unbreakable,
} from '../app/utils/format'

const formatIn = (locale: string, extra: Intl.DateTimeFormatOptions = {}) =>
  cachedDateFormat(
    (options) => new Intl.DateTimeFormat(locale, { ...options, ...extra }),
  )
const en: DateFormat = formatIn('en-GB')
const fr: DateFormat = formatIn('fr-FR')

const plain = (text: string) => text.replace(/[\u202F\u00A0]/g, ' ')

describe('formatPercent', () => {
  it('writes a percentage the way the locale does', () => {
    expect(formatPercent(11.44, 'en-GB')).toBe('11.4%')
    expect(plain(formatPercent(11.44, 'fr-FR'))).toBe('11,4 %')
  })

  it('keeps two decimals under 1 %, so a small rate does not read as zero', () => {
    expect(formatPercent(0.04, 'en-GB')).toBe('0.04%')
    expect(formatPercent(0, 'en-GB')).toBe('0%')
  })
})

describe('spanPart', () => {
  const MINUTE = 60_000

  it('names a window in one unit, hours up to two days', () => {
    expect(spanPart(15 * MINUTE)).toEqual({ amount: 15, unit: 'min' })
    expect(spanPart(24 * 60 * MINUTE)).toEqual({ amount: 24, unit: 'h' })
    expect(spanPart(7 * 24 * 60 * MINUTE)).toEqual({ amount: 7, unit: 'd' })
  })
})

describe('formatDecimal', () => {
  it('keeps one decimal under 10, none above', () => {
    expect(formatDecimal(4.25, 'en-GB')).toBe('4.3')
    expect(formatDecimal(1250.4, 'en-GB')).toBe('1,250')
  })
})

describe('formatCompactCount', () => {
  it('shortens a large count and keeps the thousands separator elsewhere', () => {
    expect(formatCompactCount(940, 'en-US')).toBe('940')
    expect(formatCompactCount(12_400, 'en-US')).toBe('12.4K')
    expect(formatCompactCount(1234, 'de-DE')).toBe('1.234')
  })
})

describe('formatRelativeDay', () => {
  const now = new Date(2026, 9, 10, 18, 0)

  it('gives the time alone today', () => {
    expect(formatRelativeDay(new Date(2026, 9, 10, 17, 33), en, now)).toBe(
      '17:33',
    )
  })

  it('names yesterday in the interface language', () => {
    const date = new Date(2026, 9, 9, 17, 33)
    expect(formatRelativeDay(date, en, now)).toBe('yesterday 17:33')
    expect(formatRelativeDay(date, fr, now)).toBe('hier 17:33')
  })

  it('names the weekday within the week', () => {
    expect(formatRelativeDay(new Date(2026, 9, 5, 9, 5), en, now)).toBe(
      'Mon 09:05',
    )
  })

  it('gives the date before, with the year when it is not this one', () => {
    expect(formatRelativeDay(new Date(2026, 8, 28, 9, 5), en, now)).toBe(
      '28 Sept, 09:05',
    )
    expect(formatRelativeDay(new Date(2025, 8, 28, 9, 5), en, now)).toBe(
      '28 Sept 2025, 09:05',
    )
  })

  it('is empty without a date', () => {
    expect(formatRelativeDay(null, en, now)).toBe('')
    expect(formatRelativeDay('not a date', en, now)).toBe('')
  })
})

describe('formatFullDateTime', () => {
  it('writes the whole date, for a tooltip', () => {
    const text = formatFullDateTime(new Date(2026, 9, 9, 17, 33), en)
    expect(text).toContain('9 October 2026')
    expect(text).toContain('17:33')
  })
})

describe('durationParts', () => {
  const MINUTE = 60_000
  const HOUR = 60 * MINUTE

  it('keeps the two largest units, rounded down', () => {
    expect(durationParts(45_400)).toEqual([{ amount: 45, unit: 's' }])
    expect(durationParts(38 * MINUTE + 59_000)).toEqual([
      { amount: 38, unit: 'min' },
    ])
    expect(durationParts(2 * HOUR + 5 * MINUTE)).toEqual([
      { amount: 2, unit: 'h' },
      { amount: 5, unit: 'min' },
    ])
    expect(durationParts(3 * 24 * HOUR + 4 * HOUR + 10 * MINUTE)).toEqual([
      { amount: 3, unit: 'd' },
      { amount: 4, unit: 'h' },
    ])
  })

  it('drops a second unit at zero', () => {
    expect(durationParts(2 * HOUR)).toEqual([{ amount: 2, unit: 'h' }])
    expect(durationParts(24 * HOUR)).toEqual([{ amount: 1, unit: 'd' }])
  })

  it('never goes below zero', () => {
    expect(durationParts(-5000)).toEqual([{ amount: 0, unit: 's' }])
  })
})

describe('formatMs', () => {
  it('writes ms, seconds from 10 s, and "< 1 ms" under a millisecond', () => {
    expect(formatMs(0, 'en-GB')).toBe('0 ms')
    expect(formatMs(0.4, 'en-GB')).toBe('< 1 ms')
    expect(formatMs(1840, 'en-GB')).toBe('1,840 ms')
    expect(formatMs(12_400, 'en-GB')).toBe('12.4 s')
    expect(plain(formatMs(12_400, 'fr-FR'))).toBe('12,4 s')
  })
})

describe('unbreakable', () => {
  it('joins a value and its unit with no-break spaces', () => {
    expect(unbreakable(formatMs(68, 'en-GB'))).toBe('68\u00A0ms')
    expect(unbreakable(formatMs(0.4, 'en-GB'))).toBe('<\u00A01\u00A0ms')
    expect(unbreakable('1,840')).toBe('1,840')
  })
})

describe('formatThreshold', () => {
  it('writes a threshold in ms under a second, in seconds from one', () => {
    expect(formatThreshold(800, 'en-GB')).toBe('800 ms')
    expect(formatThreshold(1000, 'en-GB')).toBe('1 s')
    expect(formatThreshold(1500, 'en-GB')).toBe('1.5 s')
    expect(formatThreshold(2000, 'en-GB')).toBe('2 s')
    expect(plain(formatThreshold(1500, 'fr-FR'))).toBe('1,5 s')
  })
})

describe('readExactJson', () => {
  it('gives an integer past 2^53 as a bigint and leaves the other values', () => {
    expect(
      readExactJson('{"id":12345678901234567890,"n":[7,1.5,1e30,"x"]}'),
    ).toEqual({ value: { id: 12345678901234567890n, n: [7, 1.5, 1e30, 'x'] } })
  })
})

describe('prettyBody', () => {
  it('keeps the digits of a number past 2^53', () => {
    expect(prettyBody('{"id":1234567890123456789,"rate":1.0}').text).toBe(
      '{\n  "id": 1234567890123456789,\n  "rate": 1.0\n}',
    )
  })

  it.each([
    '{"a":[1,{"b":[]},{}],"c":"x, {\\"y\\": [1]} \\\\","d":null,"e":-1.5e-7}',
    ' [ ] ',
    '"text: a, b"',
    '{\n\t"a" : [ true , false ]\n}',
  ])('indents %s as JSON.stringify does', (text) => {
    expect(prettyBody(text)).toEqual({
      text: JSON.stringify(JSON.parse(text), null, 2),
      json: true,
    })
  })
})

describe('one clock for the console', () => {
  it('writes every time on 24 hours unless the user asks otherwise', () => {
    const evening = new Date(2026, 9, 10, 20, 45, 7)
    const british = formatIn('en-GB')
    expect(formatFullDateTime(evening, british)).toContain('20:45')
    expect(formatFullDateTime(evening, british)).not.toMatch(/PM/i)
    expect(formatClock(evening, british, false, evening)).toBe('20:45:07')
    expect(
      formatRelativeDay(new Date(2026, 9, 10, 0, 5), british, evening),
    ).toBe('00:05')
    const twelve = formatIn('en-GB', { hourCycle: 'h12' })
    expect(formatClock(evening, twelve, false, evening)).toMatch(/pm/i)
  })

  it("names the day in the user's time zone", () => {
    const utc = formatIn('en-GB', { timeZone: 'UTC' })
    const tokyo = formatIn('en-GB', { timeZone: 'Asia/Tokyo' })
    const now = new Date('2026-10-10T12:00:00Z')
    const late = new Date('2026-10-10T20:00:00Z')
    expect(formatRelativeDay(late, utc, now)).toBe('20:00')
    expect(
      formatRelativeDay(late, tokyo, new Date('2026-10-11T03:00:00Z')),
    ).toBe('05:00')
    const earlier = new Date('2026-10-08T20:00:00Z')
    expect(formatRelativeDay(earlier, tokyo, now)).toBe('yesterday 05:00')
    expect(formatRelativeDay(earlier, utc, now)).toBe('Thu 20:00')
  })
})
