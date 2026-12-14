const { initializeApp } = require("firebase-admin/app");
const { getFirestore } = require("firebase-admin/firestore");
const { getMessaging } = require("firebase-admin/messaging");
const { onDocumentCreated, onDocumentUpdated } = require("firebase-functions/v2/firestore");
const logger = require("firebase-functions/logger");
initializeApp();

const db = getFirestore();
const APP_URL = "https://weirdcoderr.github.io/break-invite/";
const PROFILES = {
  "khaled@break.app": { name: "Khaled", partner: "nour@break.app" },
  "nour@break.app": { name: "Nour", partner: "khaled@break.app" }
};

async function notifyUser(email, title, body) {
  const registrations = await db.collection("push_tokens")
    .where("email", "==", email)
    .get();
  if (registrations.empty) return;

  const docs = registrations.docs;
  const result = await getMessaging().sendEachForMulticast({
    tokens: docs.map((registration) => registration.get("token")),
    notification: { title, body },
    data: { url: APP_URL },
  });

  const deletions = [];
  result.responses.forEach((response, index) => {
    if (!response.success) {
      if ([
        "messaging/invalid-registration-token",
        "messaging/registration-token-not-registered"
      ].includes(response.error?.code)) {
        deletions.push(docs[index].ref.delete());
      } else {
        logger.error("FCM notification delivery failed", {
          email,
          errorCode: response.error?.code || "unknown"
        });
      }
    }
  });
  await Promise.all(deletions);
}

function isValidInvite(data) {
  const profile = PROFILES[data?.fromEmail];
  return profile
    && profile.partner === data.toEmail
    && profile.name === data.fromName
    && data.toName === PROFILES[data.toEmail]?.name
    && ["lunch", "coffee"].includes(data.type);
}

exports.notifyOnInviteCreated = onDocumentCreated("break_invites/{inviteId}", async (event) => {
  const invite = event.data?.data();
  if (!invite || invite.status !== "pending" || !isValidInvite(invite)) return;
  const breakName = invite.type === "coffee" ? "coffee" : "lunch";
  await notifyUser(
    invite.toEmail,
    `${invite.fromName} invited you for ${breakName}`,
    invite.customMessage || invite.message || "Time for a break!"
  );
});

exports.notifyOnInviteReply = onDocumentUpdated("break_invites/{inviteId}", async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  if (!before || !after || before.status !== "pending"
    || !["accepted", "wait"].includes(after.status) || !isValidInvite(after)) return;

  const reply = after.status === "accepted" ? "On my way! 💖" : "Give me 2 mins ⏳";
  await notifyUser(after.fromEmail, `${after.toName} replied`, reply);
});

