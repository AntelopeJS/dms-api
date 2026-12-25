import { expect, it } from "vitest";
import {
  isSensitiveKey,
  REDACTED_KEY_WORDS,
} from "@/services/request-log/redaction";
import { isSecretName } from "../frontend-vue/app/utils/secretNames";

function namesAround(word: string): string[] {
  const capitalised = `${word.charAt(0).toUpperCase()}${word.slice(1)}`;
  return [
    word,
    word.toUpperCase(),
    `x-${word}`,
    `x-${word}-id`,
    `my${capitalised}`,
    `${word}Brand`,
    `${word}s`,
    `foo${word}`,
    `foo${word}bar`,
    `${word}_2`,
  ];
}

it("reads a name in the Tester as a secret when the capture does, for every word and its place in the name", () => {
  const names = [
    ...REDACTED_KEY_WORDS.flatMap(namesAround),
    "accept",
    "company",
    "XAPIKey",
    "",
  ];
  expect(names.filter(isSecretName)).toEqual(names.filter(isSensitiveKey));
});
