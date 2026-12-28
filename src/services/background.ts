import { inspect } from "node:util";
import { Logging } from "@antelopejs/interface-core/logging";
import { MS_PER_MINUTE } from "@/types";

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

/** Messages told apart at once: some hold an id, and would never repeat. */
const MAX_MESSAGES = 10;

/**
 * Logs the failures of work each request runs, so an outage does not log one
 * per request. The first failure of a message is logged at once, in full. Its
 * repeats are counted, and one line a minute at most tells the counts, without
 * the message: cut or escaped, it could show a secret the logger hides in the
 * full line. A message with no repeat in a minute is forgotten, so its next
 * failure is logged in full again. What is counted is told at the latest when
 * the process exits.
 */
export class FailureLog {
  private repeats = new Map<string, { of: string; count: number }>();
  private others = 0;
  private timer?: NodeJS.Timeout;

  constructor(private readonly prefix: string) {}

  add(...[err]: Parameters<typeof Logging.Error>): void {
    if (!this.timer) {
      this.timer = setInterval(this.tellMinute, MS_PER_MINUTE).unref();
      process.once("exit", this.stop);
    }
    const isError = err instanceof Error;
    const message = isError ? err.message : inspect(err);
    const known = this.repeats.get(message);
    if (known) {
      known.count += 1;
    } else if (this.repeats.size < MAX_MESSAGES) {
      const of = `${isError ? err.name : "failure"} first logged at ${new Date().toISOString()}`;
      this.repeats.set(message, { of, count: 0 });
      Logging.Error(this.prefix, err);
    } else {
      this.others += 1;
    }
  }

  /** Tells the repeats still counted, and forgets every message. */
  readonly stop = (): void => {
    this.tellRepeats();
    this.repeats.clear();
    clearInterval(this.timer);
    this.timer = undefined;
    process.off("exit", this.stop);
  };

  private readonly tellMinute = (): void => {
    this.tellRepeats();
    if (!this.repeats.size) this.stop();
  };

  private tellRepeats(): void {
    const counts: string[] = [];
    for (const [message, repeated] of this.repeats) {
      if (repeated.count) counts.push(`${repeated.count} more ${repeated.of}`);
      else this.repeats.delete(message);
      repeated.count = 0;
    }
    if (this.others) counts.push(`${this.others} more with other messages`);
    this.others = 0;
    if (counts.length) Logging.Error(this.prefix, counts.join(", "));
  }
}
