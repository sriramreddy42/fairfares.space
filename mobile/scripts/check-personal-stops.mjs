import assert from "node:assert/strict";
import { personalStop, privateStop, rankedStops, updateStops, stopKey } from "../src/utils/personalStops.ts";

const result = { label: "Cinema, Kamareddy", lat: 18.32, lng: 78.34, source: "google-place-search", selectionToken: "secret" };
const search = personalStop(result, "priyatakies");
assert.equal(search.label, "priyatakies");
assert.equal(search.lat, undefined);
assert.equal(search.lng, undefined);
assert.equal(search.selectionToken, undefined);
assert.equal(search.privatePoint, true);
assert.equal(personalStop(result, ""), null);
assert.equal(privateStop({ source: "geoapify-autocomplete" }), true);
assert.equal(privateStop({ source: "geoapify-autocomplete", privatePoint: false }), false);
const station = personalStop({ ...result, label: "Jubilee Bus Station", source: "public-stop" }, "JBS");
assert.equal(station.privatePoint, false);
assert.equal(station.osm, true);
let rows = updateStops([], station, "use");
rows = updateStops(rows, station, "home");
rows = updateStops(rows, station, "use");
assert.equal(rows.length, 1);
assert.equal(rows[0].favorite, "home");
rows = updateStops(rows, search, "home");
assert.equal(rows.filter(row => row.favorite === "home").length, 1);
assert.equal(rankedStops(rows, [], 1, "PRI")[0].row.label, "priyatakies");
rows = updateStops(rows, search, "unstar");
const trip = { id: "x", activityRole: "MINE", dispatchStatus: "COMPLETED", destinationLat: 18.32, destinationLng: 78.34, ownerUserId: 1 };
const activity = [trip, trip, { ...trip, id: "y" }, { ...trip, id: "z", dispatchStatus: "CANCELLED" }, { ...trip, id: "b", activityRole: "DRIVER_NOTIFICATION" }];
assert.equal(rankedStops(rows, activity, 1, "")[0].completed, 2);
assert.equal(rankedStops(rows, activity, 2, "")[0].completed, 0);
rows = updateStops(rows, station, "work");
for (let i = 0; i < 10; i++) rows = updateStops(rows, {...search,label: "Stop " + i}, "use");
assert.equal(rows.length, 7);
assert.equal(rows[0].favorite, "work");
assert.equal(rows[1].label, "Stop 9");
assert.equal(updateStops(rows, station, "remove").some(row => stopKey(row) === stopKey(station)), false);
console.log("Personal stops passed");

const { createStopShelf } = await import("../src/utils/personalStops.ts");
const disk = new Map();
const storage = {
  read: async key => disk.get(key) ?? null,
  write: async (key, value) => disk.set(key, value),
  remove: async key => disk.delete(key)
};
const a = createStopShelf(1001, storage);
await Promise.all([a(station, "use"), a(search, "use"), a(station, "home")]);
assert.equal((await createStopShelf(1002, storage)()).rows.length, 0);
const reopen = createStopShelf(1001, storage);
assert.equal((await reopen()).rows.find(r => r.label === station.label).favorite, "home");
assert.equal(disk.size, 2);
assert.ok(!JSON.stringify([...disk.values()]).includes("Cinema, Kamareddy"));
await reopen(station, "remove");
assert.equal(disk.size, 1);
await reopen(search, "remove");
assert.equal(disk.size, 0);
const offline = createStopShelf(1001, { ...storage, write: async () => { throw Error("Keychain unavailable"); } });
assert.equal((await offline(station, "star")).temporary, true);
assert.equal((await offline()).rows.length, 1);
assert.equal(disk.size, 0);
assert.equal((await createStopShelf(1001, storage)()).rows.length, 0);
console.log("Storage, account separation, deletion and temporary fallback passed");

const kamareddy = { label: "Kamareddy, TG, India", source: "active-route", lat: 18.32, lng: 78.34 };
const saved = personalStop(kamareddy, "kamareddy");
assert.equal(saved.label, kamareddy.label);
assert.equal(saved.lat, kamareddy.lat);
assert.equal(saved.lng, kamareddy.lng);
assert.equal(personalStop({...kamareddy, lat: 0, lng: 0}, "kamareddy"), null);
const shelf = createStopShelf(1003, storage);
await shelf({label: saved.label.toLowerCase(), privatePoint: true, used: 1}, "star");
await shelf(saved, "use");
const restored = (await createStopShelf(1003, storage)()).rows;
assert.equal(restored.length, 1);
assert.equal(restored[0].favorite, "star");
assert.deepEqual([restored[0].lat, restored[0].lng], [kamareddy.lat, kamareddy.lng]);
console.log("Kamareddy saved coordinates and legacy shortcut upgrade passed");
