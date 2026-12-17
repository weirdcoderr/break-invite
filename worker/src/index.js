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

function readEmailArrayField(fields, name) {
  return (fields?.[name]?.arrayValue?.values || [])
    .map((item) => item?.stringValue?.toLowerCase())
    .filter(Boolean);
}

function getFirestoreDocumentUrl(projectId, collectionName, documentId) {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/(default)/documents/${collectionName}/${encodeURIComponent(documentId)}`;
}

function getNotificationDeliveryId(event, sourceId, sourceStatus) {
  const statusPart = event === "reply" ? `_${sourceStatus}` : "";
  return `notify_${event}_${sourceId}${statusPart}`;
}

async function readNotificationDelivery(deliveryId, idToken, projectId) {
  const response = await fetch(getFirestoreDocumentUrl(
    projectId,
    "notification_deliveries",
    deliveryId
  ), {
    headers: { Authorization: `Bearer ${idToken}` }
  });
  if (response.status === 404) return null;
  if (!response.ok) {
    throw new Error(`Firestore returned HTTP ${response.status} while checking notification delivery.`);
  }
  const document = await response.json();
  return {
    status: readStringField(document.fields, "status"),
    updatedAt: document.fields?.updatedAt?.timestampValue || "",
    updateTime: document.updateTime || ""
  };
}

async function writeNotificationDelivery({
  deliveryId,
  event,
  fromEmail,
  sourceId,
  sourceStatus,
  status,
  updateTime,
  idToken,
  projectId
}) {
  const url = new URL(getFirestoreDocumentUrl(
    projectId,
    "notification_deliveries",
    deliveryId
  ));
  if (updateTime) {
    url.searchParams.append("updateMask.fieldPaths", "status");
    url.searchParams.append("updateMask.fieldPaths", "updatedAt");
    url.searchParams.set("currentDocument.updateTime", updateTime);
  } else {
    url.searchParams.set("currentDocument.exists", "false");
  }

  const fields = {
    status: { stringValue: status },
    updatedAt: { timestampValue: new Date().toISOString() }
  };
  if (!updateTime) {
    fields.event = { stringValue: event };
    fields.fromEmail = { stringValue: fromEmail };
    fields.sourceId = { stringValue: sourceId };
    if (sourceStatus) fields.sourceStatus = { stringValue: sourceStatus };
  }
  const response = await fetch(url, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${idToken}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ fields })
  });
  if ([409, 412].includes(response.status)) return null;
  if (!response.ok) {
    throw new Error(`Firestore returned HTTP ${response.status} while recording notification delivery.`);
  }
  const document = await response.json();
  if (!document.updateTime) {
    throw new Error("Firestore did not return a notification delivery update time.");
  }
  return document.updateTime;
}

async function claimNotificationDelivery({
  deliveryId,
  event,
  fromEmail,
  sourceId,
  sourceStatus,
  idToken,
  projectId
}) {
  const leaseMs = 6 * 60 * 1000;
  let existing = await readNotificationDelivery(deliveryId, idToken, projectId);
  if (existing?.status === "delivered") return null;
  if (existing?.status === "sending"
    && Date.now() - Date.parse(existing.updatedAt) < leaseMs) return null;

  const updateTime = existing?.updateTime || "";
  const claimedAt = await writeNotificationDelivery({
    deliveryId,
    event,
    fromEmail,
    sourceId,
    sourceStatus,
    status: "sending",
    updateTime,
    idToken,
    projectId
  });
  if (claimedAt) return claimedAt;

  existing = await readNotificationDelivery(deliveryId, idToken, projectId);
  if (existing?.status === "delivered") return null;
  if (existing?.status === "sending"
    && Date.now() - Date.parse(existing.updatedAt) < leaseMs) return null;
  throw new Error("Could not claim this notification for delivery.");
}

async function finishNotificationDelivery({
  deliveryId,
  status,
  updateTime,
  idToken,
  projectId
}) {
  return writeNotificationDelivery({
    deliveryId,
    status,
    updateTime,
    idToken,
    projectId
  });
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

async function readSharedSong(musicId, idToken, projectId) {
  const path = `projects/${encodeURIComponent(projectId)}/databases/(default)/documents/shared_music/${encodeURIComponent(musicId)}`;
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
    participants: readEmailArrayField(fields, "participants"),
    spotifyUrl: readStringField(fields, "spotifyUrl"),
    trackName: readStringField(fields, "trackName"),
    artistNames: readStringField(fields, "artistNames")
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

function isValidSharedSong(song) {
  const from = profiles[song.fromEmail];
  const to = profiles[song.toEmail];
  return from
    && to
    && from.partner === song.toEmail
    && to.partner === song.fromEmail
    && song.fromName === from.name
    && song.toName === to.name
    && song.participants.length === 2
    && song.participants.includes(song.fromEmail)
    && song.participants.includes(song.toEmail)
    && /^https:\/\/open\.spotify\.com\/(track|album|playlist)\/[A-Za-z0-9]{22}$/.test(song.spotifyUrl);
}

async function sendNotification(topic, title, body, appUrl) {
  const response = await fetch("https://ntfy.sh", {
    method: "POST",
    headers: {
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      topic,
      title,
      message: body,
      priority: 5,
      click: appUrl
    })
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
    if (!["/topic", "/notify", "/test-notification"].includes(url.pathname)) {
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

    if (url.pathname === "/test-notification" && request.method === "POST") {
      const topic = getTopic(user.email, env);
      if (!topic) {
        return jsonResponse({ error: "Notification topic is not configured." }, 503, env.APP_ORIGIN);
      }
      try {
        await sendNotification(
          topic,
          "Break Invite phone alert test",
          "If you received this, this ntfy topic is subscribed on your device.",
          env.APP_URL
        );
      } catch (error) {
        console.error("Could not send ntfy test notification:", error);
        return jsonResponse({ error: "Could not send the test notification." }, 502, env.APP_ORIGIN);
      }
      return jsonResponse({ sent: true }, 200, env.APP_ORIGIN);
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
    const musicEvent = input?.event === "music";
    const recordId = musicEvent ? input?.musicId : input?.inviteId;
    if (!input || !["invite", "reply", "music"].includes(input.event)
      || typeof recordId !== "string"
      || !/^[A-Za-z0-9_-]{1,64}$/.test(recordId)) {
      return jsonResponse({ error: "Invalid notification request." }, 400, env.APP_ORIGIN);
    }

    let record;
    try {
      record = musicEvent
        ? await readSharedSong(recordId, user.idToken, env.FIREBASE_PROJECT_ID)
        : await readInvite(recordId, user.idToken, env.FIREBASE_PROJECT_ID);
    } catch (error) {
      console.error(`Could not read the ${musicEvent ? "shared song" : "invite"} from Firestore:`, error);
      return jsonResponse({ error: `Could not verify the ${musicEvent ? "shared song" : "invite"}.` }, 502, env.APP_ORIGIN);
    }

    let recipientEmail;
    let title;
    let body;
    if (musicEvent) {
      if (!record || !isValidSharedSong(record) || record.fromEmail !== user.email) {
        return jsonResponse({ error: "Shared song not found or not authorized." }, 403, env.APP_ORIGIN);
      }
      recipientEmail = record.toEmail;
      title = `${record.fromName} shared a song`;
      const track = [record.trackName, record.artistNames].filter(Boolean).join(" — ").slice(0, 280);
      body = track
        ? `${track}\nOpen Break Invite to listen.`
        : "A new song was shared with you. Open Break Invite to listen.";
    } else {
      if (!record || !isValidInvite(record)) {
        return jsonResponse({ error: "Invite not found or not authorized." }, 403, env.APP_ORIGIN);
      }
      if (input.event === "invite") {
        if (record.fromEmail !== user.email || record.status !== "pending") {
          return jsonResponse({ error: "Invite notification is not authorized." }, 403, env.APP_ORIGIN);
        }
        recipientEmail = record.toEmail;
        const breakName = record.type === "coffee" ? "coffee" : "lunch";
        title = `${record.fromName} invited you for ${breakName}`;
        body = record.customMessage || record.message || "Time for a break!";
      } else {
        if (record.toEmail !== user.email || !["accepted", "wait"].includes(record.status)) {
          return jsonResponse({ error: "Reply notification is not authorized." }, 403, env.APP_ORIGIN);
        }
        recipientEmail = record.fromEmail;
        title = `${record.toName} replied`;
        body = record.status === "accepted" ? "On my way! 💖" : "Give me 2 mins ⏳";
      }
    }

    const topic = getTopic(recipientEmail, env);
    if (!topic) {
      return jsonResponse({ error: "Recipient notification topic is not configured." }, 503, env.APP_ORIGIN);
    }

    const sourceStatus = input.event === "reply" ? record.status : "";
    const deliveryId = getNotificationDeliveryId(input.event, recordId, sourceStatus);
    let deliveryLease;
    try {
      deliveryLease = await claimNotificationDelivery({
        deliveryId,
        event: input.event,
        fromEmail: user.email,
        sourceId: recordId,
        sourceStatus,
        idToken: user.idToken,
        projectId: env.FIREBASE_PROJECT_ID
      });
    } catch (error) {
      console.error("Could not claim notification delivery:", error);
      return jsonResponse({ error: "Could not safely queue the phone notification." }, 502, env.APP_ORIGIN);
    }
    if (!deliveryLease) {
      return jsonResponse({ sent: true, deduplicated: true }, 200, env.APP_ORIGIN);
    }

    try {
      await sendNotification(topic, title, body, env.APP_URL);
    } catch (error) {
      console.error("Could not send ntfy notification:", error);
      try {
        await finishNotificationDelivery({
          deliveryId,
          status: "failed",
          updateTime: deliveryLease,
          idToken: user.idToken,
          projectId: env.FIREBASE_PROJECT_ID
        });
      } catch (deliveryError) {
        console.error("Could not release failed notification delivery:", deliveryError);
      }
      return jsonResponse({ error: "Could not send the phone notification." }, 502, env.APP_ORIGIN);
    }
    try {
      await finishNotificationDelivery({
        deliveryId,
        status: "delivered",
        updateTime: deliveryLease,
        idToken: user.idToken,
        projectId: env.FIREBASE_PROJECT_ID
      });
    } catch (error) {
      console.error("Phone notification was sent, but delivery state could not be saved:", error);
    }
    return jsonResponse({ sent: true }, 200, env.APP_ORIGIN);
  }
};
