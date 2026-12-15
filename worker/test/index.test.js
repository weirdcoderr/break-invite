import assert from "node:assert/strict";
import { after, test } from "node:test";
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
  trackName: { stringValue: "Test song" },
  artistNames: { stringValue: "Test artist" }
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

function createRequest(token, body) {
  return new Request("https://worker.test/notify", {
    method: "POST",
    headers: {
      Origin: appOrigin,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify(body)
  });
}

let originalFetch;
let ntfyRequest;
let firestoreStatus = 200;
let firestoreFields = songFields;

after(() => {
  globalThis.fetch = originalFetch;
});

test("sends a song alert to the recipient topic with a link to the app", async () => {
  originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://www.googleapis.com/service_accounts/")) {
      return Response.json({ keys: [jwk] });
    }
    if (url.startsWith("https://firestore.googleapis.com/")) {
      return firestoreStatus === 200
        ? Response.json({ fields: firestoreFields })
        : new Response(null, { status: firestoreStatus });
    }
    if (url === `https://ntfy.sh/${topics.NTFY_TOPIC_NOUR}`) {
      ntfyRequest = { url, init };
      return new Response(null, { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${url}`);
  };

  const token = await createToken("khaled@break.app");
  const response = await worker.fetch(createRequest(token, {
    event: "music",
    musicId: "sharedSong123"
  }), env);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { sent: true });
  assert.equal(ntfyRequest.url, `https://ntfy.sh/${topics.NTFY_TOPIC_NOUR}`);
  assert.equal(new Headers(ntfyRequest.init.headers).get("title"), "Khaled shared a song");
  assert.equal(new Headers(ntfyRequest.init.headers).get("click"), appUrl);
  assert.match(ntfyRequest.init.body, /Test song — Test artist/);
  assert.match(ntfyRequest.init.body, /Open Break Invite to listen/);
});

test("does not notify when Firestore denies access to the shared song", async () => {
  firestoreStatus = 403;
  ntfyRequest = undefined;

  const token = await createToken("khaled@break.app");
  const response = await worker.fetch(createRequest(token, {
    event: "music",
    musicId: "someoneElsesSong"
  }), env);

  assert.equal(response.status, 403);
  assert.equal(ntfyRequest, undefined);
});

test("does not let the recipient resend a song notification as the sender", async () => {
  firestoreStatus = 200;
  firestoreFields = songFields;
  ntfyRequest = undefined;

  const token = await createToken("nour@break.app");
  const response = await worker.fetch(createRequest(token, {
    event: "music",
    musicId: "sharedSong123"
  }), env);

  assert.equal(response.status, 403);
  assert.equal(ntfyRequest, undefined);
});

test("keeps existing invite notifications working", async () => {
  firestoreFields = {
    fromEmail: { stringValue: "khaled@break.app" },
    fromName: { stringValue: "Khaled" },
    toEmail: { stringValue: "nour@break.app" },
    toName: { stringValue: "Nour" },
    type: { stringValue: "coffee" },
    status: { stringValue: "pending" },
    message: { stringValue: "" },
    customMessage: { stringValue: "Coffee?" }
  };
  ntfyRequest = undefined;

  const token = await createToken("khaled@break.app");
  const response = await worker.fetch(createRequest(token, {
    event: "invite",
    inviteId: "invite123"
  }), env);

  assert.equal(response.status, 200);
  assert.equal(ntfyRequest.url, `https://ntfy.sh/${topics.NTFY_TOPIC_NOUR}`);
  assert.equal(new Headers(ntfyRequest.init.headers).get("title"), "Khaled invited you for coffee");
  assert.equal(ntfyRequest.init.body, "Coffee?");
});
