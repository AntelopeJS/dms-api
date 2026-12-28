/**
 * The names the capture never stores a value of, as
 * `src/services/request-log/redaction.ts` lists them: the layer holds no code
 * of the backend, and `tests/secret-names.test.ts` compares the two.
 *
 * A name is split into lower-case words first. A word of the list is then
 * looked for `anywhere` in the joined words, as the `suffix` of one, as a
 * whole `word`, or as the `last` word, a number after it aside.
 */
const NAME_RULES = {
  anywhere: [
    'password',
    'passwd',
    'passphrase',
    'passcode',
    'passhash',
    'secret',
    'authorization',
    'cookie',
    'apikey',
    'privatekey',
    'credential',
    'recoverycode',
    'backupcode',
    'cardnumber',
    'securitycode',
    'pincode',
  ],
  suffix: ['token', 'pwd', 'userpass', 'otp', 'cvc', 'cvv', 'cvn', 'iban'],
  word: ['pin', 'pan', 'ssn'],
  last: ['card', 'pass'],
}

/** Whether a header, a parameter or a JSON key is named like a credential. */
export function isSecretName(name: string): boolean {
  const words: string[] =
    name
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z])(?=[A-Z][a-z])/g, '$1 ')
      .toLowerCase()
      .match(/[a-z]+|\d+/g) ?? []
  const joined = words.join('')
  return (
    NAME_RULES.anywhere.some((rule) => joined.includes(rule)) ||
    NAME_RULES.suffix.some((rule) =>
      words.some((word) => word.endsWith(rule)),
    ) ||
    NAME_RULES.word.some((rule) => words.includes(rule)) ||
    NAME_RULES.last.includes(
      words.filter((word) => !/^\d/.test(word)).at(-1) ?? '',
    )
  )
}
