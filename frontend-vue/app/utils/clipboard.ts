/**
 * Whether the browser copied `text`. It may refuse, and a page served over
 * plain HTTP has no clipboard at all.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    return false
  }
}
