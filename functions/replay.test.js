// Run after ai/replay.py against a disposable, local Firestore emulator.
const {test} = require("node:test");
const assert = require("node:assert/strict");
const {readFileSync} = require("node:fs");
const {join} = require("node:path");
const {getFirestore, Timestamp} = require("firebase-admin/firestore");
const {getMessaging} = require("firebase-admin/messaging");

const host = process.env.FIRESTORE_EMULATOR_HOST;
test("porch replay delivers one opening and closure per eligible device",
    {skip: !host, timeout: 60000}, async (t) => {
      assert.match(host, /^127\.0\.0\.1:\d+$/);
      process.env.GCLOUD_PROJECT = "demo-wildwatch";
      const {syncIncident, prepareDelivery, deliver} = require("./index");
      const db = getFirestore();
      const timeline = JSON.parse(readFileSync(
          join(__dirname, "../ai/.runtime/replay.json"), "utf8"));
      assert.equal(timeline.model, "weights/best.pt");
      assert.ok(timeline.frames.some((frame) => frame.updates.some(
          (update) => update.humanPresent && update.priority === "critical",
      )));
      const sent = [];
      t.mock.method(getMessaging(), "send", async ({token, notification}) => {
        sent.push([token, notification.body]);
        return "local-receipt";
      });
      const zones = {near: "North", far: "East", ranger: "North"};
      for (const [id, zone] of Object.entries(zones)) {
        await db.collection("users").doc(id).set({
          zone, channels: ["push"], pushToken: id,
          role: id === "ranger" ? "ranger" : "resident",
        });
      }
      const run = Date.now().toString();
      const transitions = [];
      const ids = new Set();
      for (const frame of timeline.frames) {
        for (const update of frame.updates) {
          const id = run + update.id;
          ids.add(id);
          const ref = db.collection("detections").doc(id);
          const before = await ref.get();
          const patch = {...update};
          if (update.status === "active") {
            patch.timestamp = Timestamp.now();
            patch.expiresAt = Timestamp.fromMillis(Date.now() + 20000);
          }
          await ref.set(patch, {merge: true});
          const after = await ref.get();
          const event = {params: {id}, data: {before, after}};
          await syncIncident.run(event);
          await syncIncident.run(event);
          const local = await db.doc("zones/North/alerts/" + id).get();
          if (local.exists) assert.equal(local.get("species"), "bear");
          if (!local.exists || local.get("status") === transitions.at(-1)) {
            continue;
          }
          transitions.push(local.get("status"));
          assert.equal(local.get("location"), undefined);
          const key = id + "_" + local.get("status");
          const notice = await db.doc("dispatches/" + key).get();
          await prepareDelivery.run({data: notice});
          await prepareDelivery.run({data: notice});
          const jobs = await notice.ref.collection("deliveries").get();
          assert.equal(jobs.size, 2);
          for (const data of jobs.docs) {
            await Promise.all([deliver.run({data}), deliver.run({data})]);
            assert.equal((await data.ref.get()).get("state"), "submitted");
          }
        }
      }
      assert.equal(ids.size, 1);
      assert.deepEqual(transitions, ["active", "resolved"]);
      for (const token of ["near", "ranger"]) {
        const messages = sent.filter(([id]) => id === token);
        assert.equal(messages.length, 2);
        assert.match(messages[0][1], /bear approaching/);
        assert.match(messages[1][1], /warning.*ended/);
      }
      assert.equal(sent.length, 4);
      await db.terminate();
    });
