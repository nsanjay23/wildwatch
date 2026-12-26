const {test} = require("node:test");
const assert = require("node:assert/strict");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {syncIncident, sendOtp, cameraTicket} = require("./index");

test("a resident cannot obtain a camera stream ticket", async () => {
  await assert.rejects(cameraTicket.run({
    auth: {token: {role: "resident"}}, data: {camera: "cam_02"},
  }), {code: "permission-denied"});
});

test("an invalid phone returns a callable validation error", async () => {
  await assert.rejects(sendOtp.run({data: {phone: "invalid"}}),
      {code: "invalid-argument"});
});

test("one opening and one closure survive repeated triggers", async (t) => {
  const docs = new Map();
  const writes = [];
  const incident = {
    zone: "North", species: "tiger", status: "active", warning: false,
    timestamp: Timestamp.now(),
    expiresAt: Timestamp.fromMillis(Date.now()+60000),
    location: {lat: 1, lon: 2},
  };
  docs.set("detections/test", incident);
  const snapshot = (data) => ({
    exists: Boolean(data), data: () => data, get: (name) => data?.[name],
  });
  t.mock.method(getFirestore(), "runTransaction", async (run) => run({
    get: async (ref) => snapshot(docs.get(ref.path)),
    set: (ref, data) => {
      docs.set(ref.path, data);
      writes.push(ref.path);
    },
  }));
  const event = {params: {id: "test"}, data: {
    after: snapshot(incident), before: snapshot(undefined),
  }};
  await syncIncident.run(event);
  assert.equal(writes.length, 0);
  incident.warning = true;
  await syncIncident.run(event);
  await syncIncident.run(event);
  const local = "zones/North/alerts/test";
  assert.equal(docs.get(local).status, "active");
  assert.equal(docs.get(local).location, undefined);
  incident.expiresAt = Timestamp.fromMillis(Date.now()-1000);
  await syncIncident.run(event);
  await syncIncident.run(event);
  assert.equal(docs.get(local).status, "resolved");
  assert.deepEqual(writes.filter((path) => path.startsWith("dispatches/")),
      ["dispatches/test_active", "dispatches/test_resolved"]);
});
