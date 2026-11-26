// When is it safe to run the scheduler? Not merely "the socket is open".
//
// Votes cast while the bot was offline (Wi-Fi drop, laptop asleep) are delivered as a
// backlog right after it reconnects. If the scheduler ran first, it would announce
// "nobody voted" seconds before those votes arrive. So the scheduler waits until:
//   - the connection is open AND WhatsApp has said the backlog is delivered
//     (Baileys: connection.update { receivedPendingNotifications: true }), plus a
//     moment for those messages to be decrypted and counted; and
//   - if the process itself was frozen (timer gap = the laptop slept), a hold long
//     enough for the stale socket to be noticed and replaced.
// Pure: every method takes the current time in ms.

export function createGate({ settleMs = 5_000, backlogTimeoutMs = 30_000, wakeGapMs = 120_000, wakeHoldMs = 60_000 } = {}) {
  let openAt = null; // when the current connection opened
  let backlogAt = null; // when its backlog was reported delivered
  let lastCheck = null;
  let holdUntil = 0;
  return {
    onOpen(now) {
      openAt = now;
      backlogAt = null;
    },
    onBacklogDone(now) {
      if (openAt != null && backlogAt == null) backlogAt = now;
    },
    onClose() {
      openAt = null;
      backlogAt = null;
    },
    /** Call on every timer tick. True when the scheduler may run now. */
    ready(now) {
      const slept = lastCheck != null && now - lastCheck > wakeGapMs;
      lastCheck = now;
      if (slept) {
        // The socket we think is open is probably dead; whatever arrives next is backlog.
        holdUntil = now + wakeHoldMs;
        if (openAt != null) backlogAt = null;
      }
      if (openAt == null || now < holdUntil) return false;
      // If WhatsApp never reports the backlog (it always has so far), don't wait forever.
      const readyAt = backlogAt != null ? backlogAt + settleMs : Math.max(openAt, holdUntil) + backlogTimeoutMs;
      return now >= readyAt;
    },
  };
}
