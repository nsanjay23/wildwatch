const {
  onCall,
  HttpsError,
} = require("firebase-functions/v2/https");
const {
  onDocumentWritten,
  onDocumentCreated,
} = require("firebase-functions/v2/firestore");
const {
  onSchedule,
} = require("firebase-functions/v2/scheduler");
const {initializeApp} = require("firebase-admin/app");
const {getAuth} = require("firebase-admin/auth");
const {
  getFirestore,
  FieldValue,
  Timestamp,
} = require("firebase-admin/firestore");
const {getMessaging} = require("firebase-admin/messaging");
const twilio = require("twilio");
const {randomUUID} = require("node:crypto");

initializeApp();
const db = getFirestore();
exports.cameraTicket = onCall(async (request) => {
  if (request.auth?.token.role !== "ranger") {
    throw new HttpsError("permission-denied", "Ranger access required.");
  }
  const camera = request.data?.camera;
  if (typeof camera !== "string" || !/^[\w-]+$/.test(camera)) {
    throw new HttpsError("invalid-argument", "Invalid camera.");
  }
  const [profile, source] = await Promise.all([
    db.collection("users").doc(request.auth.uid).get(),
    db.collection("cameras").doc(camera).get(),
  ]);
  if (profile.get("role") !== "ranger" || !source.exists) {
    throw new HttpsError("permission-denied", "Camera unavailable.");
  }
  const ticket = randomUUID();
  await db.collection("streamTickets").doc(ticket).create({
    camera, expiresAt: Timestamp.fromMillis(Date.now() + 45000),
  });
  return {ticket};
});
const credentials = ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"];
const verifySecrets = [...credentials, "TWILIO_VERIFY_SID"];
const client = () =>
  twilio(
      process.env.TWILIO_ACCOUNT_SID,
      process.env.TWILIO_AUTH_TOKEN,
  );
const verification = () =>
  client().verify.v2.services(process.env.TWILIO_VERIFY_SID);
const phoneOf = (request) => {
  const phone = request.data?.phone;
  if (
    typeof phone !== "string" ||
    !/^\+[1-9]\d{7,14}$/.test(phone)
  ) {
    throw new HttpsError(
        "invalid-argument",
        "Enter a valid international phone number.",
    );
  }
  return phone;
};

exports.sendOtp = onCall(
    {secrets: verifySecrets},
    async (request) => {
      const phone = phoneOf(request);
      const ref = db.collection("otpCooldown").doc(phone);
      await db.runTransaction(async (tx) => {
        const prior = await tx.get(ref);
        if (
          prior.exists &&
        prior.get("until").toMillis() > Date.now()
        ) {
          throw new HttpsError(
              "resource-exhausted",
              "Please wait a minute before requesting another code.",
          );
        }
        tx.set(ref, {
          until: Timestamp.fromMillis(Date.now() + 60000),
        });
      });
      try {
        await verification().verifications.create({
          to: phone,
          channel: "sms",
        });
      } catch {
        throw new HttpsError(
            "unavailable",
            "Could not send the code. Try again in a minute.",
        );
      }
      return {success: true};
    },
);

exports.checkOtp = onCall(
    {secrets: verifySecrets},
    async (request) => {
      const phone = phoneOf(request);
      const code = request.data.code;
      if (!/^\d{6}$/.test(code)) {
        throw new HttpsError(
            "invalid-argument",
            "Enter the six-digit code.",
        );
      }
      let check;
      try {
        check = await verification().verificationChecks.create({
          to: phone,
          code,
        });
      } catch {
        throw new HttpsError(
            "permission-denied",
            "Code expired or unavailable. Request another code.",
        );
      }
      if (check.status !== "approved") {
        throw new HttpsError(
            "permission-denied",
            "Incorrect code.",
        );
      }
      const ranger = await db
          .collection("rangers")
          .where("phone", "==", phone)
          .limit(1)
          .get();
      const role = ranger.empty ? "resident" : "ranger";
      const ref = db.collection("users").doc(phone);
      await db.runTransaction(async (tx) => {
        const old = await tx.get(ref);
        tx.set(
            ref,
            {
              phone,
              role,
              ...(!old.exists ?
            {createdAt: FieldValue.serverTimestamp()} :
            {}),
            },
            {merge: true},
        );
      });
      return {
        token: await getAuth().createCustomToken(phone, {role}),
      };
    },
);

const incidentRef = (id) => db.collection("detections").doc(id);
const active = (item) =>
  item &&
  item.status === "active" &&
  item.expiresAt?.toMillis() > Date.now();

exports.syncIncident = onDocumentWritten(
    {document: "detections/{id}", retry: true},
    async (event) => {
      const id = event.params.id;
      const zone =
      event.data.after.get("zone") ||
      event.data.before.get("zone");
      if (!zone || zone === "unknown" || zone.includes("/")) {
        return;
      }
      const local = db
          .collection("zones")
          .doc(zone)
          .collection("alerts")
          .doc(id);
      await db.runTransaction(async (tx) => {
        const [incident, prior] = await Promise.all([
          tx.get(incidentRef(id)),
          tx.get(local),
        ]);
        const item = incident.data();
        const open = active(item) && item.warning;
        if (!prior.exists && !open) return;
        const status = open ? "active" : "resolved";
        if (
          !open &&
        prior.get("status") === "resolved" &&
        prior.get("response") ===
          (item?.response || "Unassigned")
        ) {
          return;
        }
        const update = {
          status,
          species: item?.species || prior.get("species"),
          zone,
          timestamp: item?.timestamp || prior.get("timestamp"),
          expiresAt: item?.expiresAt || prior.get("expiresAt"),
          response: item?.response || "Unassigned",
          priority: item?.priority || "high",
        };
        tx.set(local, update);
        if (!prior.exists || prior.get("status") !== status) {
          tx.set(
              db.collection("dispatches").doc(id + "_" + status),
              {id, ...update},
          );
        }
      });
    },
);

exports.expireIncidents = onSchedule(
    "every 1 minutes",
    async () => {
      const stale = await db
          .collection("detections")
          .where("status", "==", "active")
          .where("expiresAt", "<=", Timestamp.now())
          .limit(400)
          .get();
      await Promise.all(
          stale.docs.map((doc) =>
            db.runTransaction(async (tx) => {
              const current = await tx.get(doc.ref);
              if (
                current.exists &&
            current.get("status") === "active" &&
            !active(current.data())
              ) {
                tx.update(doc.ref, {
                  status: "resolved",
                  deterrentState: "stopped",
                });
              }
            }),
          ),
      );
    },
);

exports.prepareDelivery = onDocumentCreated(
    {document: "dispatches/{key}", retry: true},
    async (event) => {
      const notice = event.data.data();
      const users = db
          .collection("users")
          .where("zone", "==", notice.zone);
      const rangerUsers = db
          .collection("users")
          .where("role", "==", "ranger");
      const writer = db.bulkWriter();
      const writes = [];
      for (const audience of [users, rangerUsers]) {
        for await (const person of audience.stream()) {
          for (const channel of person.get("channels") || []) {
            const ref = event.data.ref
                .collection("deliveries")
                .doc(person.id + "_" + channel);
            writes.push(
                writer
                    .create(ref, {
                      ...notice,
                      uid: person.id,
                      channel,
                      state: "queued",
                    })
                    .catch((e) => {
                      if (e.code !== 6) throw e;
                    }),
            );
          }
        }
      }
      await writer.close();
      await Promise.all(writes);
    },
);

exports.deliver = onDocumentCreated(
    {
      document: "dispatches/{key}/deliveries/{delivery}",
      secrets: credentials,
      retry: true,
    },
    async (event) => {
      const ref = event.data.ref;
      const job = event.data.data();
      const [person, incident] = await Promise.all([
        db.collection("users").doc(job.uid).get(),
        incidentRef(job.id).get(),
      ]);
      if (
        !person.exists ||
      (person.get("zone") !== job.zone &&
        person.get("role") !== "ranger") ||
      !person.get("channels")?.includes(job.channel) ||
      (job.status === "active" && !active(incident.data()))
      ) {
        return;
      }
      const claimed = await db.runTransaction(async (tx) => {
        if ((await tx.get(ref)).get("state") !== "queued") {
          return false;
        }
        tx.update(ref, {state: "sending"});
        return true;
      });
      if (!claimed) return;
      const body =
      job.status === "active" ?
        "WildWatch: " +
          job.species +
          " approaching zone " +
          job.zone +
          "." :
        "WildWatch: the " +
          job.species +
          " warning in zone " +
          job.zone +
          " has ended.";
      try {
        let receipt;
        if (job.channel === "push") {
          receipt = await getMessaging().send({
            token: person.get("pushToken"),
            notification: {title: "WildWatch", body},
          });
        } else if (job.channel === "voice") {
          const response = new twilio.twiml.VoiceResponse();
          response.say(body);
          receipt = (
            await client().calls.create({
              from: process.env.TWILIO_FROM,
              to: job.uid,
              twiml: response.toString(),
            })
          ).sid;
        } else {
          const wa = job.channel === "whatsapp";
          const message = {
            from: wa ?
            process.env.TWILIO_WHATSAPP_FROM :
            process.env.TWILIO_FROM,
            to: (wa ? "whatsapp:" : "") + job.uid,
          };
          if (wa && process.env.TWILIO_WHATSAPP_TEMPLATE) {
            message.contentSid =
            process.env.TWILIO_WHATSAPP_TEMPLATE;
            message.contentVariables = JSON.stringify({
              1: job.species,
              2: job.zone,
              3: job.status,
            });
          } else message.body = body;
          receipt = (await client().messages.create(message)).sid;
        }
        await ref.update({state: "submitted", receipt});
      } catch (error) {
      // Preserve ambiguous outcomes for review without repeating a warning.
        await ref.update({
          state: "needsReview",
          errorCode: String(error.code || "provider-error"),
        });
      }
    },
);
