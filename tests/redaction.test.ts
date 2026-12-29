import { describe, expect, it } from "vitest";
import {
  isCardNumber,
  isSensitiveKey,
  passesLuhn,
  redactSearchParams,
  redactValue,
  sanitizeBody,
} from "@/services/request-log/redaction";
import { parseBody } from "@/services/request-log/body";

describe("isSensitiveKey", () => {
  it.each([
    "password",
    "X-Api-Key",
    "portal_token",
    "accessToken",
    "accesstoken",
    "clientSecret",
    "cardNumber",
    "card_number",
    "card_cvc",
    "cvc",
    "CVV2",
    "iban",
    "customerIban",
    "card",
    "creditCard",
    "pin",
    "userPin",
    "pan",
    "ssn",
    "otp",
    "otpCode",
    "totp",
    "recovery_codes",
    "set-cookie",
    "authorization",
    "pass",
    "user_pass",
    "dbPass",
    "pwd",
    "userpwd",
    "newPwd2",
    "passphrase",
    "keyPassPhrase",
    "pass1",
    "user_pass_2",
    "userpass",
    "pass_hash",
    "passcode",
    "devicePassCode",
    "card2",
  ])("redacts %s", (key) => {
    expect(isSensitiveKey(key)).toBe(true);
  });

  it.each([
    "footprint",
    "isNotPaid",
    "slotPosition",
    "hotpink",
    "pivotPoint",
    "tokenizedAmount",
    "company",
    "spin",
    "cardBrand",
    "card_last4",
    "shipping",
    "currency",
    "passenger",
    "compass",
    "bypass",
    "passport",
    "passRate",
    "pass_count",
    "passCount",
    "passengers",
    "userPassengers",
    "compass2",
    "2ndPassRate",
  ])("keeps %s", (key) => {
    expect(isSensitiveKey(key)).toBe(false);
  });
});

it("splits a key of 64,000 capitals in time linear in its length", () => {
  const started = process.cpuUsage();
  expect(isSensitiveKey(`${"A".repeat(64_000)}_password`)).toBe(true);
  const { user, system } = process.cpuUsage(started);
  expect((user + system) / 1000).toBeLessThan(500);
});

describe("card numbers", () => {
  it("checks the Luhn digit", () => {
    expect(passesLuhn("4242424242424242")).toBe(true);
    expect(passesLuhn("4242424242424241")).toBe(false);
  });

  it("redacts a card number under any key, and counts it", () => {
    const { value, redacted } = redactValue({
      note: "paid with 4242 4242 4242 4242 today",
      number: 4111111111111111,
      createdAt: 1786399200000,
      order: "5105-1051-0510-5100",
      reference: "4242424242424241",
    });
    expect(value).toEqual({
      note: "paid with [REDACTED] today",
      number: "[REDACTED]",
      createdAt: 1786399200000,
      order: "[REDACTED]",
      reference: "4242424242424241",
    });
    expect(redacted).toBe(3);
  });

  it("redacts a card number written next to other digits, and keeps those", () => {
    const { value, redacted } = redactValue([
      "4242 4242 4242 4242 12/28",
      "4242424242424242 123",
      "order 5 5105-1051-0510-5100",
      "4242424242424242 5555555555554444",
      "10 42 42 42 42 42 42 42 42",
    ]);
    expect(value).toEqual([
      "[REDACTED] 12/28",
      "[REDACTED] 123",
      "order 5 [REDACTED]",
      "[REDACTED] [REDACTED]",
      "10 42 42 42 42 42 42 42 42",
    ]);
    expect(redacted).toBe(5);
  });

  it("leaves a long numeric id that no card network issues", () => {
    const ids = ["52345678901234565", "400000000000000002", "2000000000000006"];
    for (const id of ids)
      expect(
        passesLuhn(id),
        "Luhn-valid, but no network issues these prefixes at these lengths.",
      ).toBe(true);
    const { value, redacted } = redactValue({
      orderId: ids[0],
      snowflake: ids[1],
      tracking: `parcel ${ids[2]}`,
    });
    expect(value).toEqual({
      orderId: ids[0],
      snowflake: ids[1],
      tracking: `parcel ${ids[2]}`,
    });
    expect(redacted).toBe(0);
  });

  it("knows the cards of each network", () => {
    for (const card of [
      "4242424242424242",
      "5555555555554444",
      "2223003122003222",
      "378282246310005",
      "6011111111111117",
      "3566002020360505",
      "6200000000000005",
      "36227206271667",
    ]) {
      expect(isCardNumber(card)).toBe(true);
    }
  });

  it("redacts the card data the QA found in clear", () => {
    const { value, redacted } = redactValue({
      cardNumber: "4242 4242 4242 4242",
      card_cvc: "123",
      card: { number: "4242424242424242", cvc: "123" },
      iban: "FR7630006000011234567890189",
      footprint: "carbon-12kg",
    });
    expect(value).toEqual({
      cardNumber: "[REDACTED]",
      card_cvc: "[REDACTED]",
      card: "[REDACTED]",
      iban: "[REDACTED]",
      footprint: "carbon-12kg",
    });
    expect(redacted).toBe(4);
  });
});

describe("card numbers at the start of a longer number", () => {
  it("redacts a card number followed directly by more digits, with those digits", () => {
    const { value, redacted } = redactValue([
      "order 41111111111111119876",
      "4242424242424242123 paid",
      "4111 1111 1111 11111228",
      "3782 822463 100051234",
      "5105105105105100123 4242424242424242",
      "62000000000000000001228",
    ]);
    expect(value).toEqual([
      "order [REDACTED]",
      "[REDACTED] paid",
      "[REDACTED]",
      "[REDACTED]",
      "[REDACTED] [REDACTED]",
      "[REDACTED]",
    ]);
    expect(redacted).toBe(7);
    expect(
      sanitizeBody(
        parseBody('{"ref":41111111111111119876}'),
        "application/json",
      ),
    ).toEqual({ text: '{"ref":"[REDACTED]"}', redacted: 1 });
  });

  it("keeps a longer number whose first digits only look like a card", () => {
    const kept = [
      "41111111111111129876",
      "4222222222222000001",
      "98764111111111111111",
      "1786399200000 1786399200001",
    ];
    expect(redactValue(kept)).toEqual({ value: kept, redacted: 0 });
  });
});

describe("redactSearchParams", () => {
  it("counts the redacted parameters", () => {
    const { value, redacted } = redactSearchParams(
      new URLSearchParams("token=a&api_key=b&page=2&page=3"),
    );
    expect(value.toString()).toBe(
      "token=%5BREDACTED%5D&api_key=%5BREDACTED%5D&page=2&page=3",
    );
    expect(redacted).toBe(2);
  });
});

describe("sanitizeBody", () => {
  it("says why a body is not stored", () => {
    expect(sanitizeBody(parseBody("{nope"), "application/json")).toMatchObject({
      omitted: "malformed",
    });
    expect(sanitizeBody(parseBody("<a/>"), "application/xml")).toMatchObject({
      omitted: "not-json",
    });
    expect(
      sanitizeBody(parseBody('"a token"'), "application/json"),
    ).toMatchObject({
      omitted: "not-json",
    });
  });

  it("keeps the answers for the bodies a client sends as text", () => {
    const text = JSON.stringify({
      user: { name: "Jane", password: "x", tags: ["a", 4242424242424242] },
      list: [1, null, true, { token: "t" }],
      note: "paid with 4242 4242 4242 4242",
      nothing: null,
    });
    const expected = {
      text: '{"user":{"name":"Jane","password":"[REDACTED]","tags":["a","[REDACTED]"]},"list":[1,null,true,{"token":"[REDACTED]"}],"note":"paid with [REDACTED]","nothing":null}',
      redacted: 4,
    };
    expect(sanitizeBody(parseBody(text), "application/json")).toEqual(expected);
    expect(
      sanitizeBody(parseBody(Buffer.from(text)), "application/json"),
    ).toEqual(expected);
    expect(
      sanitizeBody(parseBody(JSON.parse(text)), "application/json"),
    ).toEqual(expected);
  });

  it("keeps the digits of an integer past 2^53, unless they are a card number", () => {
    const text =
      '{"id":12345678901234567890,"ids":[-9007199254740993,7],"pay":4000000000000000006,"rate":1234567890123456.5}';
    expect(sanitizeBody(parseBody(text), "application/json")).toEqual({
      text: '{"id":12345678901234567890,"ids":[-9007199254740993,7],"pay":"[REDACTED]","rate":1234567890123456.5}',
      redacted: 1,
    });
    expect(
      sanitizeBody(parseBody("12345678901234567890"), "application/json"),
    ).toEqual({ omitted: "not-json", redacted: 0 });
  });

  it("keeps the answers for bodies that are not objects", () => {
    expect(sanitizeBody(parseBody("null"), "application/json")).toEqual({
      omitted: "not-json",
      redacted: 0,
    });
    expect(sanitizeBody(parseBody(12), "application/json")).toEqual({
      omitted: "not-json",
      redacted: 0,
    });
    expect(sanitizeBody(parseBody(10n), "application/json")).toEqual({
      omitted: "not-json",
      redacted: 0,
    });
    expect(
      sanitizeBody(
        parseBody(() => 1),
        "application/json",
      ),
    ).toEqual({
      omitted: "not-json",
      redacted: 0,
    });
    expect(sanitizeBody(parseBody({ big: 10n }), "application/json")).toEqual({
      omitted: "malformed",
      redacted: 0,
    });
  });

  it("cuts a deeply nested body at the redaction depth, however deep it goes", () => {
    const depth = 20_000;
    const nested = "[".repeat(depth) + "]".repeat(depth);
    const { text, redacted } = sanitizeBody(
      parseBody(nested),
      "application/json",
    );
    expect(text).toBe("[".repeat(32) + '"[REDACTED]"' + "]".repeat(32));
    expect(redacted).toBe(1);
  });

  it("redacts a form and counts it", () => {
    expect(
      sanitizeBody(
        parseBody("password=x&card=4242424242424242&name=Jane"),
        "application/x-www-form-urlencoded",
      ),
    ).toEqual({
      text: "password=%5BREDACTED%5D&card=%5BREDACTED%5D&name=Jane",
      redacted: 2,
    });
  });
});

describe("sanitizeBody on a body set as an object", () => {
  it("stores a Date field the way the client received it", () => {
    expect(
      sanitizeBody(parseBody({ at: new Date(0), n: 1 }), "application/json"),
    ).toEqual({
      text: '{"at":"1970-01-01T00:00:00.000Z","n":1}',
      redacted: 0,
    });
  });

  it("stores a class instance as its toJSON form, then redacts that form", () => {
    class Session {
      readonly #secret = "kept out of the JSON form";

      get id(): string {
        return this.#secret.slice(0, 4);
      }

      toJSON() {
        return { id: this.id, token: "abc", cards: ["4242424242424242"] };
      }
    }
    expect(
      sanitizeBody(parseBody({ session: new Session() }), "application/json"),
    ).toEqual({
      text: '{"session":{"id":"kept","token":"[REDACTED]","cards":["[REDACTED]"]}}',
      redacted: 2,
    });
  });

  it("stores a class instance without toJSON by its own enumerable fields", () => {
    class Row {
      id = 7;
      password = "x";
    }
    expect(sanitizeBody(parseBody([new Row()]), "application/json")).toEqual({
      text: '[{"id":7,"password":"[REDACTED]"}]',
      redacted: 1,
    });
  });

  it("omits a body that serialises to a scalar", () => {
    expect(sanitizeBody(parseBody(new Date(0)), "application/json")).toEqual({
      omitted: "not-json",
      redacted: 0,
    });
    expect(
      sanitizeBody(parseBody({ toJSON: () => undefined }), "application/json"),
    ).toEqual({ omitted: "not-json", redacted: 0 });
  });

  it("stores the fields a client received, and none that JSON drops", () => {
    expect(
      sanitizeBody(
        parseBody({
          password: undefined,
          tag: () => 1,
          n: 1,
          list: [undefined],
        }),
        "application/json",
      ),
    ).toEqual({ text: '{"n":1,"list":[null]}', redacted: 0 });
  });

  it("omits a circular body as malformed, as it is for any body JSON cannot hold", () => {
    interface Loop {
      id: number;
      self?: Loop;
    }
    const body: Loop = { id: 1 };
    body.self = body;
    expect(sanitizeBody(parseBody(body), "application/json")).toEqual({
      omitted: "malformed",
      redacted: 0,
    });
  });
});
