/**
 * node --test api/rivieracam/_lib/streamSignedUrl.test.js
 */
const { describe, it } = require("node:test");
const assert = require("node:assert/strict");
const { isCfLiveUid, getCustomerCode } = require("./streamSignedUrl");

describe("isCfLiveUid", () => {
  it("acepta UID Stream tipico", () => {
    assert.equal(isCfLiveUid("9ab724f8a1b2c3d4e5f60718"), true);
    assert.equal(isCfLiveUid("abcDEF0123456789_-xyz"), true);
  });
  it("rechaza tunel, piloto local y vacio", () => {
    assert.equal(isCfLiveUid("pilot_local_hls"), false);
    assert.equal(isCfLiveUid("https://abc.localhost.run/hls"), false);
    assert.equal(isCfLiveUid(""), false);
    assert.equal(isCfLiveUid(null), false);
  });
});

describe("getCustomerCode", () => {
  it("lee CF_STREAM_CUSTOMER_CODE", () => {
    const prev = process.env.CF_STREAM_CUSTOMER_CODE;
    process.env.CF_STREAM_CUSTOMER_CODE = " xyz ";
    assert.equal(getCustomerCode(), "xyz");
    if (prev === undefined) delete process.env.CF_STREAM_CUSTOMER_CODE;
    else process.env.CF_STREAM_CUSTOMER_CODE = prev;
  });
});
