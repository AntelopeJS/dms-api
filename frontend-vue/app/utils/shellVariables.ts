/**
 * Variables a shell or its session already gives a value, which a snippet
 * would send in place of the reader's, or which setting would break.
 */
const SHELL_VARIABLES: ReadonlySet<string> = new Set([
  'PATH',
  'HOME',
  'USER',
  'USERNAME',
  'LOGNAME',
  'UID',
  'EUID',
  'GID',
  'EGID',
  'PPID',
  'GROUPS',
  'PWD',
  'OLDPWD',
  'CDPATH',
  'FPATH',
  'MANPATH',
  'TMPDIR',
  'SHELL',
  'SHLVL',
  'TERM',
  'TTY',
  'DISPLAY',
  'HOST',
  'HOSTNAME',
  'HOSTTYPE',
  'OSTYPE',
  'MACHTYPE',
  'LANG',
  'LANGUAGE',
  'TZ',
  'MAIL',
  'MAILPATH',
  'EDITOR',
  'VISUAL',
  'PAGER',
  'IFS',
  'ENV',
  'PROMPT',
  'COLUMNS',
  'LINES',
  'REPLY',
  'RANDOM',
  'SECONDS',
  'LINENO',
  'EPOCHSECONDS',
  'HISTFILE',
  'HISTSIZE',
  'HISTCMD',
  'OPTARG',
  'OPTIND',
  'ARGC',
])

/** `apiKey`, `x-api-key` → `API_KEY`, `X_API_KEY`; `user` → `USER_VALUE`. */
export function variableName(raw: string): string {
  const name = raw
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/[^a-z0-9]+/gi, '_')
    .replace(/^_+|_+$/g, '')
    .toUpperCase()
  if (!name) return 'VALUE'
  if (SHELL_VARIABLES.has(name)) return `${name}_VALUE`
  return /^\d/.test(name) ? `_${name}` : name
}
