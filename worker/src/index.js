import { createRemoteJWKSet, jwtVerify } from "jose";

const firebaseKeys = createRemoteJWKSet(
  new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com")
);

const profiles = {
  "khaled@break.app": { name: "Khaled", partner: "nour@break.app" },
  "nour@break.app": { name: "Nour", partner: "khaled@break.app" }
};

function jsonResponse(data, status, origin) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Vary": "Origin"
    }
  });
}

function readStringField(fields, name) {
  return fields?.[name]?.stringValue || "";
}

function getTopic(email, env) {
  const topic = email === "khaled@break.app"
    ? env.NTFY_TOPIC_KHALED
    : env.NTFY_TOPIC_NOUR;
  return /^[A-Za-z0-9_-]{16,64}$/.test(topic || "") ? topic : null;
}

async function authenticate(request, projectId) {
  const match = request.headers.get("Authorization")?.match(/^Bearer (.+)$/);
  if (!match) return null;

  const { payload } = await jwtVerify(match[1], firebaseKeys, {
    issuer: `https://securetoken.google.com/${projectId}`,
    audience: projectId,
    algorithms: ["RS256"]
  });
  const email = typeof payload.email === "string" ? payload.email.toLowerCase() : "";
  if (!payload.sub || !profiles[email]) return null;

  return { email, idToken: match[1] };
}

async function readInvite(inviteId, idToken, projectId) {
  const path = `projects/${encodeURIComponent(projectId)}/databases/(default)/documents/break_invites/${encodeURIComponent(inviteId)}`;
  const response = await fetch(`https://firestore.googleapis.com/v1/${path}`, {
    headers: { Authorization: `Bearer ${idToken}` }
  });
  if ([401, 403, 404].includes(response.status)) return null;
  if (!response.ok) {
    throw new Error(`Firestore returned HTTP ${response.status}.`);
  }
  const document = await response.json();
  const fields = document.fields || {};
  return {
    fromEmail: readStringField(fields, "fromEmail").toLowerCase(),
    fromName: readStringField(fields, "fromName"),
    toEmail: readStringField(fields, "toEmail").toLowerCase(),
    toName: readStringField(fields, "toName"),
    type: readStringField(fields, "type"),
    message: readStringField(fields, "message"),
    customMessage: readStringField(fields, "customMessage"),
    status: readStringField(fields, "status")
  };
}

function isValidInvite(invite) {
  const from = profiles[invite.fromEmail];
  const to = profiles[invite.toEmail];
  return from
    && to
    && from.partner === invite.toEmail
    && to.partner === invite.fromEmail
    && invite.fromName === from.name
    && invite.toName === to.name
    && ["lunch", "coffee"].includes(invite.type);
}

async function sendNotification(topic, title, body, appUrl) {
  const response = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
    method: "POST",
    headers: {
      Title: title,
      Priority: "high",
      Click: appUrl
    },
    body
  });
  if (!response.ok) {
    throw new Error(`ntfy returned HTTP ${response.status}.`);
  }
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (origin !== env.APP_ORIGIN) {
      return new Response("Forbidden", { status: 403 });
    }

    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: {
          "Access-Control-Allow-Origin": env.APP_ORIGIN,
          "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
          "Access-Control-Allow-Headers": "Authorization, Content-Type",
          "Access-Control-Max-Age": "86400",
          "Vary": "Origin"
        }
      });
    }

    const url = new URL(request.url);
    if (url.pathname !== "/topic" && url.pathname !== "/notify") {
      return new Response("Not found", { status: 404 });
    }

    let user;
    try {
      user = await authenticate(request, env.FIREBASE_PROJECT_ID);
    } catch (error) {
      console.warn("Firebase ID token verification failed:", error);
      return jsonResponse({ error: "Authentication failed." }, 401, env.APP_ORIGIN);
    }
    if (!user) {
      return jsonResponse({ error: "Authentication required." }, 401, env.APP_ORIGIN);
    }

    if (url.pathname === "/topic" && request.method === "GET") {
      const topic = getTopic(user.email, env);
      if (!topic) {
        return jsonResponse({ error: "Notification topic is not configured." }, 503, env.APP_ORIGIN);
      }
      return jsonResponse({ topic }, 200, env.APP_ORIGIN);
    }

    if (url.pathname !== "/notify" || request.method !== "POST") {
      return jsonResponse({ error: "Method not allowed." }, 405, env.APP_ORIGIN);
    }

    let input;
    try {
      input = await request.json();
    } catch {
      return jsonResponse({ error: "Invalid JSON body." }, 400, env.APP_ORIGIN);
    }
    if (!input || !["invite", "reply"].includes(input.event)
      || typeof input.inviteId !== "string"
      || !/^[A-Za-z0-9_-]{1,64}$/.test(input.inviteId)) {
      return jsonResponse({ error: "Invalid notification request." }, 400, env.APP_ORIGIN);
    }

    let invite;
    try {
      invite = await readInvite(input.inviteId, user.idToken, env.FIREBASE_PROJECT_ID);
    } catch (error) {
      console.error("Could not read the invite from Firestore:", error);
      return jsonResponse({ error: "Could not verify the invite." }, 502, env.APP_ORIGIN);
    }
    if (!invite || !isValidInvite(invite)) {
      return jsonResponse({ error: "Invite not found or not authorized." }, 403, env.APP_ORIGIN);
    }

    let recipientEmail;
    let title;
    let body;
    if (input.event === "invite") {
      if (invite.fromEmail !== user.email || invite.status !== "pending") {
        return jsonResponse({ error: "Invite notification is not authorized." }, 403, env.APP_ORIGIN);
      }
      recipientEmail = invite.toEmail;
      const breakName = invite.type === "coffee" ? "coffee" : "lunch";
      title = `${invite.fromName} invited you for ${breakName}`;
      body = invite.customMessage || invite.message || "Time for a break!";
    } else {
      if (invite.toEmail !== user.email || !["accepted", "wait"].includes(invite.status)) {
        return jsonResponse({ error: "Reply notification is not authorized." }, 403, env.APP_ORIGIN);
      }
      recipientEmail = invite.fromEmail;
      title = `${invite.toName} replied`;
      body = invite.status === "accepted" ? "On my way! 💖" : "Give me 2 mins ⏳";
    }

    const topic = getTopic(recipientEmail, env);
    if (!topic) {
      return jsonResponse({ error: "Recipient notification topic is not configured." }, 503, env.APP_ORIGIN);
    }

    try {
      await sendNotification(topic, title, body, env.APP_URL);
    } catch (error) {
      console.error("Could not send ntfy notification:", error);
      return jsonResponse({ error: "Could not send the phone notification." }, 502, env.APP_ORIGIN);
    }
    return jsonResponse({ sent: true }, 200, env.APP_ORIGIN);
  }
};
