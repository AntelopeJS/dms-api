import { withStoredCalls } from '../../../utils/storedCalls'
import {
  type DraftRequest,
  historyEntry,
  loadDraft,
  saveDraft,
  saveHistory,
} from '../../../utils/testerHistory'
import type { TesterResult } from '../../../utils/testerRequest'
import type { TesterState } from './useTesterState'

/**
 * Files a finished call under the route that sent it: its history, and the
 * screen if it still shows that route, else its draft. A call cancelled from
 * the screen stays off the history; one abandoned by a route change is kept,
 * as the API may have received it. Nothing is stored once another user signed in.
 */
export function useTesterCommit(
  state: Pick<TesterState, 'history' | 'session'>,
  showResult: (value: TesterResult | null, fresh?: boolean) => void,
) {
  const { history, session } = state

  function commit(
    ref: string,
    sentMethod: string,
    sentPath: string,
    snapshot: DraftRequest,
    outcome: TesterResult,
  ) {
    const shown = !session.unmounted && session.activeRef === ref
    if (!session.owned()) {
      if (shown) showResult(outcome, true)
      return
    }
    if (outcome.error !== 'aborted' || outcome.abandoned) {
      const entry = historyEntry(sentMethod, sentPath, snapshot, outcome)
      const known = shown ? history.value : []
      const list = withStoredCalls(ref, [entry, ...known])
      if (shown) history.value = list
      saveHistory(ref, list)
    }
    if (!shown) {
      const draft = loadDraft(ref)
      saveDraft(ref, {
        ...(draft ?? { request: snapshot, origin: 'example', replay: null }),
        result: outcome,
      })
      return
    }
    showResult(outcome, true)
  }
  return { commit }
}
