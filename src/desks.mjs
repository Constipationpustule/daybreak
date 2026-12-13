// Keep the SDK ownership values stable. Only a user toggle releases a manual lock.
const running = { ownership: "agent", locked: false };
const waiting = { ownership: "agentDelegatedToUser", locked: false };
const taken = { ownership: "agentDelegatedToUser", locked: true };
const done = { ownership: "user", locked: false };
const stopped = { ownership: "user", locked: true };

export function nextControl(s, event) {
  if (event === "stop") return stopped;
  if (s.agentBlocked) return null;
  if (event === "toggle") return s.ownership === "agent" ? taken : running;
  if (s.locked) return null;
  switch (event) {
    case "claim":
      return running;
    case "resume":
      return s.ownership === "user" ? null : running;
    case "complete":
      return s.ownership === "agent" ? done : null;
    case "handoff":
      return s.ownership === "agent" ? waiting : null;
    default:
      throw new Error("Unknown control event: " + event);
  }
}

// Share a single iterator so slow tabs occupy only their own worker.
export async function capturePreviews(desks, capture) {
  const queue = desks.values();
  async function worker() {
    for (const desk of queue) await capture(desk);
  }
  await Promise.all(Array.from({ length: Math.min(3, desks.length) }, worker));
}
