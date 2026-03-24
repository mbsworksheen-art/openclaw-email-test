import fs from "fs";

export function loadImapState(stateFile) {
  try {
    const raw = fs.readFileSync(stateFile, "utf8");
    const parsed = JSON.parse(raw);
    return {
      maxUid: Number(parsed.maxUid) || 0,
      processedMessageIds: Array.isArray(parsed.processedMessageIds)
        ? parsed.processedMessageIds.slice(-2000)
        : []
    };
  } catch {
    return { maxUid: 0, processedMessageIds: [] };
  }
}

export function persistImapState(stateFile, state) {
  fs.writeFileSync(stateFile, JSON.stringify(state, null, 2), "utf8");
}
