import { describe, it, expect, vi, beforeEach } from "vitest";
import { registerMassBatch, notifyMassCallEnd } from "./mass-batch";

// Each test uses a fresh chatId so leftover state from previous tests
// cannot interfere (the module-level Map persists across tests in the same
// worker process).
let chatId: string;
let onComplete: (codeRejected: number, total: number) => void;
let onProgress: (completed: number, total: number) => void;

beforeEach(() => {
  chatId = `chat-${Math.random().toString(36).slice(2)}`;
  onComplete = vi.fn<(codeRejected: number, total: number) => void>();
  onProgress = vi.fn<(completed: number, total: number) => void>();
});

// ── Basic completion ─────────────────────────────────────────────────────────

describe("registerMassBatch / notifyMassCallEnd", () => {
  it("calls onComplete after all registered SIDs report an outcome", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", true);
    expect(onComplete).not.toHaveBeenCalled();
    notifyMassCallEnd(chatId, "sid-2", true);
    expect(onComplete).toHaveBeenCalledOnce();
  });

  it("reports idempotent progress only for registered SIDs", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2"], onComplete, onProgress);
    notifyMassCallEnd(chatId, "unknown", true);
    expect(onProgress).not.toHaveBeenCalled();
    notifyMassCallEnd(chatId, "sid-1", true);
    notifyMassCallEnd(chatId, "sid-1", true);
    notifyMassCallEnd(chatId, "sid-2", false, "transfer");
    expect(onProgress).toHaveBeenNthCalledWith(1, 1, 2);
    expect(onProgress).toHaveBeenNthCalledWith(2, 2, 2);
    expect(onProgress).toHaveBeenCalledTimes(2);
  });

  it("passes correct counts: 0 rejections when all succeed", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2", "sid-3"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", true);
    notifyMassCallEnd(chatId, "sid-2", true);
    notifyMassCallEnd(chatId, "sid-3", true);
    expect(onComplete).toHaveBeenCalledWith(0, 3);
  });

  // ── Rejection counting ───────────────────────────────────────────────────

  it("counts code_rejected: 2 of 2 → onComplete(2, 2)", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-2", false, "code_rejected");
    expect(onComplete).toHaveBeenCalledWith(2, 2);
  });

  it("counts code_rejected: 3 of 4 → onComplete(3, 4)", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2", "sid-3", "sid-4"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-2", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-3", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-4", true);
    expect(onComplete).toHaveBeenCalledWith(3, 4);
  });

  it("counts code_rejected: 1 of 2 → onComplete(1, 2)", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-2", true);
    expect(onComplete).toHaveBeenCalledWith(1, 2);
  });

  it("other fail reasons are not counted as code_rejected", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2", "sid-3"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", false, "transfer");
    notifyMassCallEnd(chatId, "sid-2", false, "card_rejected");
    notifyMassCallEnd(chatId, "sid-3", false, "code_rejected");
    expect(onComplete).toHaveBeenCalledWith(1, 3);
  });

  // ── Deduplication: same SID only counts once ─────────────────────────────

  it("ignores duplicate callSid — second event for same SID is a no-op", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", false, "code_rejected");
    // Duplicate webhook (TwiML + status both firing for the same call).
    notifyMassCallEnd(chatId, "sid-1", false, "code_rejected");
    // Batch still has 1 pending → onComplete must NOT fire yet.
    expect(onComplete).not.toHaveBeenCalled();
    // Second real call completes the batch.
    notifyMassCallEnd(chatId, "sid-2", true);
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledWith(1, 2);
  });

  it("ignores duplicate regardless of outcome mismatch (success then failure)", () => {
    registerMassBatch(chatId, ["sid-1", "sid-2"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", true);                     // first: success
    notifyMassCallEnd(chatId, "sid-1", false, "code_rejected");   // duplicate: ignored
    notifyMassCallEnd(chatId, "sid-2", true);
    expect(onComplete).toHaveBeenCalledWith(0, 2); // rejection was ignored
  });

  it("handles many duplicates without decrementing pending below zero", () => {
    registerMassBatch(chatId, ["sid-1"], onComplete);
    for (let i = 0; i < 10; i++) {
      notifyMassCallEnd(chatId, "sid-1", false, "code_rejected");
    }
    expect(onComplete).toHaveBeenCalledOnce();
    expect(onComplete).toHaveBeenCalledWith(1, 1);
  });

  // ── Cross-flow isolation: unrelated SIDs must NOT affect the batch ───────

  it("ignores completions from unrelated saldo calls (different SIDs) in the same chat", () => {
    registerMassBatch(chatId, ["sid-A", "sid-B"], onComplete);

    // An unrelated /ss or /saldo call fires its callback for the same chat.
    notifyMassCallEnd(chatId, "sid-unrelated-1", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-unrelated-2", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-unrelated-3", true);

    // Batch is NOT complete yet — only batch SIDs count.
    expect(onComplete).not.toHaveBeenCalled();

    // Registered SIDs complete normally.
    notifyMassCallEnd(chatId, "sid-A", true);
    notifyMassCallEnd(chatId, "sid-B", true);

    // Unrelated code_rejected events did NOT inflate the rejection count.
    expect(onComplete).toHaveBeenCalledWith(0, 2);
  });

  it("unrelated SIDs do not trigger early batch completion", () => {
    registerMassBatch(chatId, ["sid-A", "sid-B", "sid-C"], onComplete);

    // Two unrelated calls come in — batch must remain open.
    notifyMassCallEnd(chatId, "sid-X", true);
    notifyMassCallEnd(chatId, "sid-Y", true);
    expect(onComplete).not.toHaveBeenCalled();

    // Real batch calls.
    notifyMassCallEnd(chatId, "sid-A", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-B", false, "code_rejected");
    notifyMassCallEnd(chatId, "sid-C", false, "code_rejected");
    expect(onComplete).toHaveBeenCalledWith(3, 3);
  });

  // ── Edge cases ───────────────────────────────────────────────────────────

  it("is a no-op when chatId has no registered batch", () => {
    expect(() => notifyMassCallEnd("no-batch", "sid-1", true)).not.toThrow();
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("does not register a batch for an empty SID list", () => {
    registerMassBatch(chatId, [], onComplete);
    // No batch was opened, so any event is a no-op.
    notifyMassCallEnd(chatId, "sid-1", true);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("cleans up after completion so post-batch events are no-ops", () => {
    registerMassBatch(chatId, ["sid-1"], onComplete);
    notifyMassCallEnd(chatId, "sid-1", true);
    expect(onComplete).toHaveBeenCalledOnce();
    // Any further events (including real SIDs that fire late) should do nothing.
    notifyMassCallEnd(chatId, "sid-2", false, "code_rejected");
    expect(onComplete).toHaveBeenCalledOnce(); // still only once
  });
});
