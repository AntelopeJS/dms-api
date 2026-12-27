import { closingOf, skipLiteral, splitTopLevel } from "./decorators";

/**
 * Best-effort error-code inference for route handlers.
 *
 * The runtime doesn't expose declared error responses, so we scan the
 * handler's source text for the conventional patterns used in this
 * codebase: `assert(cond, code, reason?)` from `@antelopejs/interface-api-util`
 * and direct `throw new HTTPResult(code, ...)` constructions. The result
 * is informative, not authoritative — refactors that hide the literal
 * status behind a constant will silently drop the inference.
 *
 * Replace this whole file when an `@ApiError(...)` decorator or a similar
 * declarative point lands; the public `probeHandlerErrors` shape can stay.
 */
export interface InferredErrorCode {
  status: number;
  reason: string | null;
  source: "assert" | "HTTPResult";
}

/**
 * A call to `assert` or `HTTPResult` up to its opening bracket. The `\)?`
 * absorbs the `(0, mod_1.assert)(...)` shape TypeScript emits for imports.
 */
const ERROR_CALL = /(?<![\w$])(assert|HTTPResult)\)?\s*\(/y;
const STATUS = /^\d{3}\b/;
const TEXT = /^(["'`])((?:\\[\s\S]|(?!\1)[^\\])*)\1$/;
const REASON_FIELD = /^(?:error|message|reason)\s*:\s*([\s\S]*)$/;

/**
 * The reason after a status: a text, or the `error`, `message` or `reason` of
 * an object, as in `new HTTPResult(422, { error: "Insufficient stock" })`.
 */
function reasonOf(argument = ""): string | null {
  if (argument.startsWith("{")) {
    const [reason] = splitTopLevel(argument.slice(1, -1)).flatMap((field) => {
      const value = field.match(REASON_FIELD)?.[1];
      return value === undefined ? [] : [reasonOf(value)];
    });
    return reason ?? null;
  }
  const text = argument.match(TEXT)?.[2];
  return text?.replaceAll(/\\(["'`\\])/g, "$1") ?? null;
}

export function probeHandlerErrors(handler: Function): InferredErrorCode[] {
  const text = handlerSource(handler);
  const found = new Map<number, InferredErrorCode>();
  for (let index = 0; index < text.length; index += 1) {
    const next = skipLiteral(text, index);
    if (next > index) {
      index = next - 1;
      continue;
    }
    ERROR_CALL.lastIndex = index;
    const call = ERROR_CALL.exec(text);
    if (!call) continue;
    const source = call[1] === "assert" ? "assert" : "HTTPResult";
    const open = index + call[0].length - 1;
    const args = splitTopLevel(text.slice(open + 1, closingOf(text, open)));
    const [code = "", reason] = source === "assert" ? args.slice(1) : args;
    const status = Number(code.match(STATUS)?.[0]);
    if (!isPlausibleErrorStatus(status) || found.has(status)) continue;
    found.set(status, { status, reason: reasonOf(reason), source });
  }
  return [...found.values()].sort((a, b) => a.status - b.status);
}

function handlerSource(fn: Function): string {
  try {
    return Function.prototype.toString.call(fn);
  } catch {
    return "";
  }
}

function isPlausibleErrorStatus(status: number): boolean {
  return status >= 400 && status < 600;
}
