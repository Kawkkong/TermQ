const { initializeApp } = require("firebase-admin/app");
const { getDatabase } = require("firebase-admin/database");
const { onValueWritten } = require("firebase-functions/v2/database");
const { onSchedule } = require("firebase-functions/v2/scheduler");

initializeApp({
  databaseURL: "https://termq-party-default-rtdb.asia-southeast1.firebasedatabase.app"
});

const REGION = "asia-southeast1";
const ACTIVE_WINDOW_MS = 35_000;
const PRESENCE_PATH = "/room/presence";
const NOW_PLAYING_PATH = "/room/nowPlaying";

function countActivePresence(snapshot, now) {
  let count = 0;
  snapshot.forEach((child) => {
    const lastSeen = Number(child.child("lastSeen").val() || 0);
    if (lastSeen > 0 && now - lastSeen <= ACTIVE_WINDOW_MS) count += 1;
  });
  return count;
}

async function pauseIfRoomIsEmpty(reason) {
  const db = getDatabase();
  const now = Date.now();
  const presenceSnapshot = await db.ref(PRESENCE_PATH).get();

  if (countActivePresence(presenceSnapshot, now) > 0) {
    return { paused: false, reason: "listeners-online" };
  }

  const trackRef = db.ref(NOW_PLAYING_PATH);
  const result = await trackRef.transaction((current) => {
    if (!current || current.isPlaying !== true) return;

    // The browser writes a playback checkpoint every ~5 seconds.
    // Freeze at the last confirmed checkpoint; never delete or modify the queue.
    const checkpoint = Number(current.lastActivePos);
    const fallback = Number(current.basePosition);
    const position = Number.isFinite(checkpoint) && checkpoint >= 0
      ? checkpoint
      : (Number.isFinite(fallback) && fallback >= 0 ? fallback : 0);

    return {
      ...current,
      isPlaying: false,
      basePosition: position,
      pausedAt: now,
      updatedAt: now,
      pausedReason: "no-listeners",
      pauseSource: "server",
      pauseReasonDetail: reason
    };
  }, undefined, false);

  return { paused: Boolean(result.committed), reason: result.committed ? "room-empty" : "already-paused" };
}

// Server-side onDisconnect handling: this still runs when the final browser closes
// and no browser remains online to execute pagehide or a presence listener.
exports.pauseWhenPresenceChanges = onValueWritten(
  { ref: "/room/presence/{presenceId}", region: REGION },
  async () => {
    await pauseIfRoomIsEmpty("presence-changed");
  }
);

// Safety net for stale presence records when a disconnect notification is delayed
// or a mobile browser is suspended without a clean socket close.
exports.reconcileRoomPresence = onSchedule(
  { schedule: "every 1 minutes", timeZone: "Asia/Bangkok", region: REGION },
  async () => {
    await pauseIfRoomIsEmpty("scheduled-presence-reconciliation");
  }
);
