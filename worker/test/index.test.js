import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import worker from "../src/index.js";

const projectId = "break-invite";
const appOrigin = "https://weirdcoderr.github.io";
const appUrl = "https://weirdcoderr.github.io/break-invite/";
const topics = {
  NTFY_TOPIC_KHALED: "khaled_test_topic_123",
  NTFY_TOPIC_NOUR: "nour_test_topic_456"
};
const env = {
  FIREBASE_PROJECT_ID: projectId,
  APP_ORIGIN: appOrigin,
  APP_URL: appUrl,
  ...topics
};
const songFields = {
  fromEmail: { stringValue: "khaled@break.app" },
  fromName: { stringValue: "Khaled" },
  toEmail: { stringValue: "nour@break.app" },
  toName: { stringValue: "Nour" },
  participants: {
    arrayValue: {
      values: [
        { stringValue: "khaled@break.app" },
        { stringValue: "nour@break.app" }
      ]
    }
  },
  spotifyUrl: { stringValue: "https://open.spotify.com/track/0123456789012345678901" },
  trackName: { stringValue: "Song 🎵" },
  artistNames: { stringValue: "Test artist" }
};
const inviteFields = {
  fromEmail: { stringValue: "khaled@break.app" },
  fromName: { stringValue: "Khaled" },
  toEmail: { stringValue: "nour@break.app" },
  toName: { stringValue: "Nour" },
  type: { stringValue: "coffee" },
  status: { stringValue: "pending" },
  message: { stringValue: "" },
  customMessage: { stringValue: "Coffee?" }
};

const { privateKey, publicKey } = await generateKeyPair("RS256");
const jwk = await exportJWK(publicKey);
jwk.kid = "break-invite-test-key";
jwk.alg = "RS256";
jwk.use = "sig";

async function createToken(email) {
  return new SignJWT({ email })
    .setProtectedHeader({ alg: "RS256", kid: jwk.kid })
    .setIssuer(`https://securetoken.google.com/${projectId}`)
    .setAudience(projectId)
    .setSubject("test-user")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

function createRequest(token, path, body, method = body === undefined ? "GET" : "POST") {
  return new Request(`https://worker.test${path}`, {
    method,
    headers: {
      Origin: appOrigin,
      Authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "Content-Type": "application/json" })
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
}

function firestoreDocumentFields(fields) {
  return Object.fromEntries(
    Object.entries(fields).map(([key, value]) => [key, structuredClone(value)])
  );
}

let originalFetch;
let firestoreStatus = 200;
let sourceFields = {};
let sourceCollection = "shared_music";
let deliveryDocuments;
let notificationRequests;
let ntfyStatus = 200;
let updateTimeCounter = 0;

function resetState({ collection = "shared_music", fields = songFields, status = 200 } = {}) {
  sourceCollection = collection;
  sourceFields = fields;
  firestoreStatus = status;
  deliveryDocuments = new Map();
  notificationRequests = [];
  ntfyStatus = 200;
}

before(() => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = new URL(String(input));
    if (url.href.startsWith("https://www.googleapis.com/service_accounts/")) {
      return Response.json({ keys: [jwk] });
    }
    if (url.origin === "https://firestore.googleapis.com") {
      const pathParts = url.pathname.split("/").filter(Boolean);
      const collectionName = decodeURIComponent(pathParts.at(-2));
      const documentId = decodeURIComponent(pathParts.at(-1));
      if (collectionName === "notification_deliveries") {
        if (init.method !== "PATCH") {
          const delivery = deliveryDocuments.get(documentId);
          return delivery
            ? Response.json(delivery)
            : new Response(null, { status: 404 });
        }

        const fields = (await new Request(url, init).json()).fields;
        const existing = deliveryDocuments.get(documentId);
        if (url.searchParams.get("currentDocument.exists") === "false") {
          if (existing) return new Response(null, { status: 409 });
          const delivery = {
            name: `notification_deliveries/${documentId}`,
            fields: firestoreDocumentFields(fields),
            updateTime: `2026-12-17T00:00:${String(++updateTimeCounter).padStart(2, "0")}Z`
          };
          deliveryDocuments.set(documentId, delivery);
          return Response.json(delivery);
        }

        if (!existing
          || url.searchParams.get("currentDocument.updateTime") !== existing.updateTime) {
          return new Response(null, { status: 409 });
        }
        for (const [key, value] of Object.entries(fields)) {
          existing.fields[key] = structuredClone(value);
        }
        existing.updateTime = `2026-12-17T00:00:${String(++updateTimeCounter).padStart(2, "0")}Z`;
        return Response.json(existing);
      }

      if (firestoreStatus !== 200) return new Response(null, { status: firestoreStatus });
      const expectedDocumentId = sourceCollection === "shared_music" ? "sharedSong123" : "invite123";
      if (collectionName !== sourceCollection || documentId !== expectedDocumentId) {
        return new Response(null, { status: 404 });
      }
      return Response.json({ fields: sourceFields });
    }
    if (url.origin === "https://ntfy.sh") {
      notificationRequests.push({ url, init });
      return new Response(null, { status: ntfyStatus });
    }
    throw new Error(`Unexpected fetch: ${url.href}`);
  };
});

after(() => {
  globalThis.fetch = originalFetch;
});

test("sends a song alert as JSON and suppresses duplicate requests", async () => {
  resetState();
  const token = await createToken("khaled@break.app");
  const body = { event: "music", musicId: "sharedSong123" };
  const firstResponse = await worker.fetch(createRequest(token, "/notify", body), env);
  const duplicateResponse = await worker.fetch(createRequest(token, "/notify", body), env);

  assert.equal(firstResponse.status, 200);
  assert.deepEqual(await firstResponse.json(), { sent: true });
  assert.equal(duplicateResponse.status, 200);
  assert.deepEqual(await duplicateResponse.json(), { sent: true, deduplicated: true });
  assert.equal(notificationRequests.length, 1);
  assert.equal(notificationRequests[0].url.href, "https://ntfy.sh/");
  assert.deepEqual(Object.keys(notificationRequests[0].init.headers), ["Content-Type"]);
  const notification = JSON.parse(notificationRequests[0].init.body);
  assert.equal(notification.topic, topics.NTFY_TOPIC_NOUR);
  assert.equal(notification.title, "Khaled shared a song");
  assert.match(notification.message, /Song 🎵 — Test artist/);
  assert.equal(notification.priority, 5);
  assert.equal(notification.click, appUrl);
});

test("does not notify when Firestore denies access to a shared song", async () => {
  resetState({ status: 403 });
  const token = await createToken("khaled@break.app");
  const response = await worker.fetch(createRequest(token, "/notify", {
    event: "music",
    musicId: "sharedSong123"
  }), env);

  assert.equal(response.status, 403);
  assert.equal(notificationRequests.length, 0);
});

test("does not let the recipient resend a song notification as the sender", async () => {
  resetState();
  const token = await createToken("nour@break.app");
  const response = await worker.fetch(createRequest(token, "/notify", {
    event: "music",
    musicId: "sharedSong123"
  }), env);

  assert.equal(response.status, 403);
  assert.equal(notificationRequests.length, 0);
});

test("sends reply notifications for accepted and wait statuses", async (t) => {
  for (const [status, message] of [
    ["accepted", "On my way! 💖"],
    ["wait", "Give me 2 mins ⏳"]
  ]) {
    await t.test(status, async () => {
      resetState({
        collection: "break_invites",
        fields: {
          ...inviteFields,
          status: { stringValue: status }
        }
      });
      const token = await createToken("nour@break.app");
      const response = await worker.fetch(createRequest(token, "/notify", {
        event: "reply",
        inviteId: "invite123"
      }), env);

      assert.equal(response.status, 200);
      assert.equal(notificationRequests.length, 1);
      const notification = JSON.parse(notificationRequests[0].init.body);
      assert.equal(notification.topic, topics.NTFY_TOPIC_KHALED);
      assert.equal(notification.title, "Nour replied");
      assert.equal(notification.message, message);
      assert.equal(notification.click, appUrl);
    });
  }
});

test("rejects reply notifications for pending or invalid invite statuses", async (t) => {
  for (const status of ["pending", "cancelled", ""]) {
    await t.test(status || "empty", async () => {
      resetState({
        collection: "break_invites",
        fields: {
          ...inviteFields,
          status: { stringValue: status }
        }
      });
      const token = await createToken("nour@break.app");
      const response = await worker.fetch(createRequest(token, "/notify", {
        event: "reply",
        inviteId: "invite123"
      }), env);

      assert.equal(response.status, 403);
      assert.equal(notificationRequests.length, 0);
    });
  }
});

test("rejects invite notifications after the invite is no longer pending", async () => {
  resetState({
    collection: "break_invites",
    fields: {
      ...inviteFields,
      status: { stringValue: "accepted" }
    }
  });
  const token = await createToken("khaled@break.app");
  const response = await worker.fetch(createRequest(token, "/notify", {
    event: "invite",
    inviteId: "invite123"
  }), env);

  assert.equal(response.status, 403);
  assert.equal(notificationRequests.length, 0);
});

test("returns the authenticated user's ntfy topic", async () => {
  resetState();
  const token = await createToken("nour@break.app");
  const response = await worker.fetch(createRequest(token, "/topic"), env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { topic: topics.NTFY_TOPIC_NOUR });
});

test("returns a clear error when the user's ntfy topic is not configured", async () => {
  resetState();
  const token = await createToken("nour@break.app");
  const response = await worker.fetch(
    createRequest(token, "/topic"),
    { ...env, NTFY_TOPIC_NOUR: "" }
  );

  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { error: "Notification topic is not configured." });
});

test("sends a test alert only to the authenticated user's topic", async () => {
  resetState();
  const token = await createToken("nour@break.app");
  const response = await worker.fetch(
    createRequest(token, "/test-notification", undefined, "POST"),
    env
  );

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: true });
  assert.equal(notificationRequests.length, 1);
  assert.deepEqual(JSON.parse(notificationRequests[0].init.body), {
    topic: topics.NTFY_TOPIC_NOUR,
    title: "Break Invite phone alert test",
    message: "If you received this, this ntfy topic is subscribed on your device.",
    priority: 5,
    click: appUrl
  });
});

test("reports ntfy failure when sending a test alert", async () => {
  resetState();
  ntfyStatus = 503;
  const token = await createToken("khaled@break.app");
  const response = await worker.fetch(
    createRequest(token, "/test-notification", undefined, "POST"),
    env
  );

  assert.equal(response.status, 502);
  assert.deepEqual(await response.json(), { error: "Could not send the test notification." });
  assert.equal(notificationRequests.length, 1);
  assert.equal(
    JSON.parse(notificationRequests[0].init.body).topic,
    topics.NTFY_TOPIC_KHALED
  );
});

test("rejects an invalid notification request", async () => {
  resetState();
  const token = await createToken("khaled@break.app");
  const response = await worker.fetch(createRequest(token, "/notify", {
    event: "reply",
    inviteId: "invalid id"
  }), env);

  assert.equal(response.status, 400);
  assert.equal(notificationRequests.length, 0);
});
