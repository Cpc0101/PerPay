import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  alipayLaunchFillsAmount,
  alipayMoneyScanLaunchUrl,
  alipayQrLaunchUrl,
  formatAlipayYuanAmount,
  parseAlipayUserId,
} from "../src/shared/collection-code.ts";

describe("alipayQrLaunchUrl amount prefill", () => {
  it("keeps the original payload when no payable amount is supplied", () => {
    assert.equal(
      alipayQrLaunchUrl("https://qr.alipay.com/fkx12345?t=1"),
      "alipays://platformapi/startapp?saId=10000007&qrcode=https%3A%2F%2Fqr.alipay.com%2Ffkx12345%3Ft%3D1",
    );
    assert.equal(formatAlipayYuanAmount(0), null);
    assert.equal(formatAlipayYuanAmount(-1), null);
    assert.equal(formatAlipayYuanAmount(8.91), null);
    assert.equal(
      alipayQrLaunchUrl("https://qr.alipay.com/fkx12345?t=1", 0),
      "alipays://platformapi/startapp?saId=10000007&qrcode=https%3A%2F%2Fqr.alipay.com%2Ffkx12345%3Ft%3D1",
    );
  });

  it("best-effort prefills amount and money on the QR payload and the scheme", () => {
    assert.equal(formatAlipayYuanAmount(891), "8.91");
    assert.equal(
      alipayQrLaunchUrl("https://qr.alipay.com/2mJingYingCode", 891),
      "alipays://platformapi/startapp?saId=10000007&qrcode=https%3A%2F%2Fqr.alipay.com%2F2mJingYingCode%3Famount%3D8.91%26money%3D8.91&amount=8.91&money=8.91",
    );
    assert.equal(
      alipayQrLaunchUrl("https://qr.alipay.com/fkx12345?t=1&amount=0.01", 1001),
      "alipays://platformapi/startapp?saId=10000007&qrcode=https%3A%2F%2Fqr.alipay.com%2Ffkx12345%3Ft%3D1%26amount%3D10.01%26money%3D10.01&amount=10.01&money=10.01",
    );
    assert.equal(
      alipayQrLaunchUrl("https://qr.alipay.com/fkx12345?money=0.01&amount=0.01", 1001),
      "alipays://platformapi/startapp?saId=10000007&qrcode=https%3A%2F%2Fqr.alipay.com%2Ffkx12345%3Fmoney%3D10.01%26amount%3D10.01&amount=10.01&money=10.01",
    );
  });

  it("preserves uppercase hosts and HTTP payloads when attaching amount", () => {
    assert.equal(
      alipayQrLaunchUrl("HTTP://QR.ALIPAY.COM/FKXABC", 1),
      "alipays://platformapi/startapp?saId=10000007&qrcode=HTTP%3A%2F%2FQR.ALIPAY.COM%2FFKXABC%3Famount%3D0.01%26money%3D0.01&amount=0.01&money=0.01",
    );
  });

  it("rejects non-Alipay payloads even when an amount is supplied", () => {
    assert.equal(alipayQrLaunchUrl("javascript:alert(1)", 100), null);
    assert.equal(
      alipayQrLaunchUrl("alipays://platformapi/startapp?appId=20000123", 100),
      null,
    );
  });

  it("opens a money-scan scheme with payable cents filled when a userId is present", () => {
    assert.equal(parseAlipayUserId("2088532425276547"), "2088532425276547");
    assert.equal(parseAlipayUserId("2m619195dtd6ttpgp5mmj45"), null);
    const url = alipayQrLaunchUrl(
      "https://qr.alipay.com/2mJingYingCode",
      2013,
      "2088532425276547",
    );
    assert.equal(
      url,
      "alipays://platformapi/startapp?appId=20000123&actionType=scan&biz_data=" +
        encodeURIComponent(JSON.stringify({ s: "money", u: "2088532425276547", a: "20.13" })),
    );
    assert.equal(alipayLaunchFillsAmount(url), true);
    assert.equal(alipayMoneyScanLaunchUrl("not-a-user", 2013), null);
    assert.equal(
      alipayQrLaunchUrl("https://qr.alipay.com/2mJingYingCode", 2013, "2m619195dtd6ttpgp5mmj45"),
      "alipays://platformapi/startapp?saId=10000007&qrcode=https%3A%2F%2Fqr.alipay.com%2F2mJingYingCode%3Famount%3D20.13%26money%3D20.13&amount=20.13&money=20.13",
    );
  });
});
