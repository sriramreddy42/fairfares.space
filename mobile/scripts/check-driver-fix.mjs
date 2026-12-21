import assert from "node:assert/strict";
import { createDriverPublisher, driverLocationOptions } from "../src/utils/driverFix.ts";

const original = Date.now;
let now = 100000;
Date.now = () => now;
const sent = [];
const fix = () => ({ timestamp: now, coords: { latitude: 39, longitude: -104 } });
try {
  assert.equal(driverLocationOptions.distanceInterval, 0);
  const publish = createDriverPublisher(async (...args) => sent.push(args));
  await Promise.all([publish("a", fix()), publish("a", fix())]);
  now += 14999;
  await publish("a", fix());
  assert.equal(sent.length, 1);
  now++;
  await publish("a", fix());
  assert.equal(sent.length, 1);
  const nearby = fix();
  nearby.coords.latitude += 0.0002;
  await publish("a", nearby);
  assert.equal(sent.length, 1);
  const moved = fix();
  moved.coords.latitude += 0.0003;
  await publish("a", moved);
  assert.equal(sent.length, 2);
  now += 59999;
  await publish("a", { ...moved, timestamp: now });
  assert.equal(sent.length, 2);
  now++;
  await publish("a", { ...moved, timestamp: now });
  assert.equal(sent.length, 3);
  now += 15000;
  await publish("a", fix());
  assert.deepEqual(sent[3], ["a", 39, -104, now]);
  await publish("b", fix());
  assert.equal(sent.length, 5);
  now += 60000;
  for (const timestamp of [now - 31000, now + 6000, NaN]) await publish("b", { ...fix(), timestamp });
  assert.equal(sent.length, 5);
  let attempts = 0;
  const retry = createDriverPublisher(async () => { if (++attempts === 1) throw Error("offline"); });
  await assert.rejects(retry("a", fix()), /offline/);
  await retry("a", fix());
  assert.equal(attempts, 2);
  console.log("Driver fix timing, stationary updates, handoff, stale fixes and retry passed");
} finally {
  Date.now = original;
}
