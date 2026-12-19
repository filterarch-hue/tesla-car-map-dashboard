import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const storage = new Map();
globalThis.localStorage = {
  getItem: (key) => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: (key) => storage.delete(key),
};
storage.set('navidash.cloud.token', JSON.stringify('test-token'));
const requests = [];
let locationSupported = false;
globalThis.fetch = async (_url, init) => {
  requests.push(JSON.parse(init.body));
  return new Response(JSON.stringify(locationSupported ? { locationAcknowledged: requests.at(-1).locations.map((p) => p.t) } : {}), { status: 200 });
};
const { CarCloud } = await import(pathToFileURL(resolve(process.argv[2])).href);
const cloud = new CarCloud();
cloud.addLocation({ t: Date.now(), lat: 14.9, lng: 102.1, accuracy: 5 });
await cloud.sync();
assert.equal(cloud.waiting, 1, 'older cloud must not silently discard locations');
assert.equal(cloud.error, 'ยังส่งขึ้นคลาวด์ไม่ได้');
locationSupported = true;
await cloud.sync();
assert.equal(cloud.waiting, 0, 'acknowledged location should leave the queue');
assert.equal(requests[0].locations[0].lat, 14.9);
assert.equal(requests[1].locations[0].lng, 102.1);
cloud.addLocation({ t: Date.now() - 8 * 86400_000, lat: 1, lng: 2, accuracy: null });
await cloud.sync();
assert.equal(requests[2].locations.length, 0, 'old queued locations must not be uploaded');
console.log('Car location upload queue tests passed');
