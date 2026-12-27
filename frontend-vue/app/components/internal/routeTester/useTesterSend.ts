import { byteLength } from '../../../utils/format'
import { secretNames } from '../../../utils/testerHistory'
import {
  markedHeaders,
  neverSent,
  newRequestId,
  sendTesterRequest,
  TesterError,
  type TesterRequest,
  type TesterResult,
} from '../../../utils/testerRequest'
import { useTesterCommit } from './useTesterCommit'
import { useTesterConfirm } from './useTesterConfirm'
import type { TesterState } from './useTesterState'

type Common = Pick<TesterResult, 'auth' | 'secrets' | 'requestId' | 'at'>

function failedOutcome(
  cause: unknown,
  started: number,
  common: Common,
): TesterResult {
  return {
    status: 0,
    durationMs: Math.round(performance.now() - started),
    headers: {},
    body: '',
    error: cause instanceof TesterError ? cause.code : 'unexpected',
    message: cause instanceof Error ? cause.message : String(cause),
    ...common,
  }
}

/** Sending a call: the confirmation, the signed source mark, the request itself and its filing. */
export function useTesterSend(
  state: TesterState,
  showResult: (value: TesterResult | null, fresh?: boolean) => void,
  presenter: ReturnType<typeof useApiErrorPresenter>,
) {
  const {
    ROUTE_CHANGED,
    sourceTokens,
    sending,
    draftRequest,
    path,
    auth,
    request,
    blocker,
    route,
    session,
  } = state
  const { confirmSend } = useTesterConfirm(state)
  const { commit } = useTesterCommit(state, showResult)

  async function mintSource(): Promise<string | undefined> {
    try {
      return (await sourceTokens.get()).value
    } catch (cause) {
      presenter.presentError(cause, { fallbackKey: 'api.tester.source_failed' })
      return undefined
    }
  }

  async function confirmedSource(ref: string): Promise<string | undefined> {
    session.preparing = true
    try {
      if (!(await confirmSend(ref)) || session.activeRef !== ref)
        return undefined
      return await mintSource()
    } finally {
      session.preparing = false
    }
  }

  async function perform(
    sentPath: string,
    outgoing: TesterRequest,
    controller: AbortController,
    common: Common,
  ): Promise<TesterResult | null> {
    const started = performance.now()
    try {
      const answer = await sendTesterRequest(
        sentPath,
        window.location.origin,
        outgoing,
        controller.signal,
      )
      return {
        ...answer,
        bodySize: byteLength(answer.body),
        durationMs: Math.round(performance.now() - started),
        ...common,
      }
    } catch (cause) {
      if (
        cause instanceof TesterError &&
        cause.response &&
        neverSent(cause.code)
      ) {
        presenter.presentError(cause, {
          fallbackKey: `api.tester.errors.${cause.code}.title`,
        })
        return null
      }
      return failedOutcome(cause, started, common)
    } finally {
      if (session.inFlight?.controller === controller) {
        session.inFlight = null
        sending.value = false
      }
    }
  }

  async function send() {
    const value = route.value
    if (sending.value || session.preparing || !value || blocker.value) return
    const ref = value.ref
    const sentPath = path.value
    const snapshot = draftRequest.value
    const confirmed = request.value
    const sentAuth = auth.value
    const source = await confirmedSource(ref)
    if (source === undefined || session.activeRef !== ref) return
    const requestId = newRequestId()
    const outgoing: TesterRequest = {
      ...confirmed,
      headers: markedHeaders(confirmed.headers, requestId, source),
    }
    const controller = new AbortController()
    session.inFlight = { controller, ref }
    sending.value = true
    const common: Common = { auth: sentAuth, requestId, at: Date.now() }
    const sentSecrets = secretNames(outgoing.headers)
    if (sentSecrets.length) common.secrets = sentSecrets
    let outcome = await perform(sentPath, outgoing, controller, common)
    if (!outcome) return
    if (controller.signal.reason === ROUTE_CHANGED && outcome.error)
      outcome = { ...outcome, error: 'aborted', abandoned: true }
    commit(ref, value.method, sentPath, snapshot, outcome)
  }

  function cancel() {
    session.inFlight?.controller.abort()
  }

  return { confirmSend, send, cancel, commit }
}
