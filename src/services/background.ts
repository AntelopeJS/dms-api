import { Logging } from "@antelopejs/interface-core/logging";

let isStopping = false;

/** Has {@link logBackgroundFailure} log again, when the module starts. */
export function startBackgroundWork(): void {
  isStopping = false;
}

/**
 * Tells that the databases are about to go. Every start runs the background
 * work again, so what a stop cuts is no failure.
 */
export function stopBackgroundWork(): void {
  isStopping = true;
}

/** Logs why background work failed, unless a stop cut it. */
export function logBackgroundFailure(
  ...failure: Parameters<typeof Logging.Error>
): void {
  if (!isStopping) Logging.Error(...failure);
}
