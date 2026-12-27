type ReplaceParam = (name: string, value: string) => string;

/** `file-:id.pdf` as its text and its `:name` in turn: `file-`, `id`, `.pdf`. */
const PARAMETER = /:([a-z0-9]+)/i;

/**
 * A value ends at the first character of the text after its `:name`, or with
 * the segment, as the router of `@antelopejs/api` reads it.
 */
function mapSegment(
  pattern: string,
  segment: string,
  replace: ReplaceParam,
): string {
  const [prefix, ...parts] = pattern.split(PARAMETER);
  let mapped = prefix;
  let start = prefix.length;
  for (let index = 0; index < parts.length; index += 2) {
    const [name, text] = parts.slice(index, index + 2);
    const end = text ? segment.indexOf(text[0], start) : segment.length;
    if (end < 0) return segment;
    mapped += replace(name, segment.slice(start, end)) + text;
    start = end + text.length;
  }
  return mapped;
}

/**
 * `rawPath` with each value of the route `location` it matched given by
 * `replace`: a `:name` segment, the parts of a `file-:id.:ext` one, and the
 * segments a `::name` catches, joined by `/`. The rest stays as requested,
 * doubled and trailing slashes too.
 */
export function mapPathParams(
  location: string,
  rawPath: string,
  replace: ReplaceParam,
): string {
  const patterns = location.split("/").filter(Boolean);
  const pieces = rawPath.split("/");
  const filled = [...pieces.keys()].filter((index) => pieces[index]);
  const catchAll = patterns.findIndex((pattern) => pattern.startsWith("::"));
  const single = catchAll < 0 ? patterns : patterns.slice(0, catchAll);
  for (const [index, pattern] of single.entries()) {
    const at = filled[index];
    pieces[at] = mapSegment(pattern, pieces[at], replace);
  }
  if (catchAll < 0) return pieces.join("/");

  const after = patterns.length - catchAll - 1;
  const caught = filled.slice(catchAll, filled.length - after);
  const value = caught.map((index) => pieces[index]).join("/");
  const mapped = replace(patterns[catchAll].slice(2), value);
  if (mapped !== value) {
    const [first] = caught;
    pieces.splice(first, caught[caught.length - 1] - first + 1, mapped);
  }
  return pieces.join("/");
}

/** The names of the values {@link mapPathParams} reads for a route `location`. */
export function pathParamNames(location: string): string[] {
  return location
    .split("/")
    .flatMap((segment) =>
      segment.startsWith("::")
        ? [segment.slice(2)]
        : segment.split(PARAMETER).filter((_, index) => index % 2 === 1),
    );
}

/**
 * Whether the pattern segment `file-:id.pdf` answers `segment`: a value stops
 * at the first character of the text after its `:name`, as the router reads it.
 */
export function segmentMatches(pattern: string, segment: string): boolean {
  const [prefix, ...parts] = pattern.split(PARAMETER);
  let source = RegExp.escape(prefix);
  for (let index = 1; index < parts.length; index += 2) {
    const text = parts[index];
    const value = text ? `[^${RegExp.escape(text[0])}]*` : ".*";
    source += value + RegExp.escape(text);
  }
  return new RegExp(`^${source}$`).test(segment);
}
