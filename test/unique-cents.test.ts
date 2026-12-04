import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  uniqueCentsPayload,
  withUniqueCentsPayload,
} from "../src/qnq/unique-cents.ts";

describe("unique-cents 经营码 overlay", () => {
  it("maps ¥20.01–¥20.05 to the live 45t remote-collect payloads", () => {
    assert.equal(uniqueCentsPayload(2001), "https://qr.alipay.com/45t17136tla51tochihcw56");
    assert.equal(uniqueCentsPayload(2005), "https://qr.alipay.com/45t187645m2kafu8bdtayff");
    assert.equal(uniqueCentsPayload(2000), null);
    assert.equal(uniqueCentsPayload(2006), null);
    assert.equal(
      withUniqueCentsPayload(2002, "https://qr.alipay.com/2m619195dtd6ttpgp5mmj45"),
      "https://qr.alipay.com/45t16331wjoy1qylaghcm57",
    );
    assert.equal(
      withUniqueCentsPayload(1990, "https://qr.alipay.com/2m619195dtd6ttpgp5mmj45"),
      "https://qr.alipay.com/2m619195dtd6ttpgp5mmj45",
    );
    assert.equal(
      withUniqueCentsPayload(2001, "https://qr.alipay.com/fkx-test-code-2026"),
      "https://qr.alipay.com/fkx-test-code-2026",
    );
  });
});
