import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { setConfig } from "@/config";
import { SettingsPage } from "@/pages/settings";

const form = SettingsPage.form.serializeSync();

function inputOf(id: string) {
  const field = form.options?.fields.find((entry) => entry.id === id);
  if (!field) throw new Error(`no field ${id}`);
  return "component" in field ? field.component : undefined;
}

const servedForm = z.object({
  fields: z.array(
    z.object({
      id: z.string(),
      defaultValue: z.unknown(),
      component: z.object({ options: z.unknown() }).optional(),
    }),
  ),
});

/** The field `id` as a request for the page answers it. */
async function servedField(id: string) {
  const options: unknown = await SettingsPage.form.onFilterCallback?.(
    new Set(),
    form.options,
    "",
    { tenantId: "t1", user: undefined },
  );
  return servedForm.parse(options).fields.find((field) => field.id === id);
}

afterEach(() => setConfig());

describe("SettingsPage", () => {
  it("takes no body limit above the one of the module, which caps it", async () => {
    setConfig({ requestLogMaxBodySize: 200 * 1024 });
    expect(await servedField("requestLogMaxBodyKb")).toMatchObject({
      defaultValue: 200,
      component: { options: { min: 0, max: 200, step: 1 } },
    });
    setConfig({ requestLogMaxBodySize: 0 });
    expect(await servedField("requestLogMaxBodyKb")).toMatchObject({
      component: { options: { min: 0, max: 0 } },
    });
  });

  it("draws its numbers with the console's number input, on their bounds", () => {
    expect(inputOf("requestLogMaxBodyKb")).toEqual({
      componentName: "DmsApiSettingNumberInput",
      options: { min: 0, max: 10_240, step: 1 },
    });
    expect(inputOf("requestSlownessThresholdMs")).toEqual({
      componentName: "DmsApiSettingNumberInput",
      options: { min: 50, max: 600_000, step: 50 },
    });
  });

  it("lays the three route scopes on one row of cards", () => {
    expect(inputOf("scope")).toMatchObject({
      componentName: "dms-choice-cards",
      options: { columns: 3 },
    });
  });

  it("keeps the retentions on the console's inputs", () => {
    expect(inputOf("requestLogRetentionDays")?.componentName).toBe(
      "DmsApiRetentionInput",
    );
    expect(inputOf("statisticsLifetimeDays")?.options).toMatchObject({
      choices: [30, 60, 90],
    });
  });

  it("draws the headers with the DMS tags input", () => {
    expect(inputOf("requestLogCaptureHeaders")?.componentName).not.toMatch(
      /^DmsApi/,
    );
    expect(inputOf("requestLogCaptureHeaders")?.options).toMatchObject({
      max: 50,
    });
  });
});
