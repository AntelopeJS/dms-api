import "./fixture";
import "./fixture-routes";
import "./fixture-members";
import "./fixture-user-data";
import "./automation-stub/routes";
import { ImplementInterface } from "@antelopejs/interface-core";
import { applyRetentions } from "./fixture-event-store";

export async function construct(): Promise<void> {
  if (process.env.VERIFY_API_AUTOMATION !== "1") return;
  ImplementInterface(await import("@antelopejs/interface-dms-automation"), await import("./automation-stub/implementation"));
}

/** Applies the retentions of the event store when a journey asks for it: it does so by itself at night only. */
export async function start(): Promise<void> {
  if (process.env.VERIFY_API_APPLY_RETENTIONS === "1") await applyRetentions();
}

export function destroy(): void {}

export function stop(): void {}
