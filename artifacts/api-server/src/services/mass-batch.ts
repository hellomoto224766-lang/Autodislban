/**
 * Batch tracking for /mass (bulk saldo queries).
 *
 * Detects whether the user's stored access code was rejected by the IVR
 * across a significant fraction of calls in one batch so the user can be
 * prompted to update it with /miclave.
 *
 * Each batch is registered with the *exact* set of Twilio CallSids that were
 * launched by that /mass run. Only completions for those SIDs are counted;
 * unrelated saldo calls (from /ss, /saldo, etc.) in the same chat are silently
 * ignored, so the warning is never triggered by activity outside the batch.
 *
 * Each SID is counted exactly once even if multiple Twilio webhook events
 * (TwiML callback, status, recording) all attempt to report the same outcome.
 *
 * This module has no Telegraf dependency — the "send warning" side-effect is
 * injected via a callback at registration time so the logic can be unit-tested
 * independently.
 */

export interface MassBatchEntry {
  total: number;
  pending: number;
  codeRejected: number;
  /**
   * CallSids that belong to this batch and have NOT yet been counted.
   * — Membership check: is this SID mine?
   * — Remove on first count: ensures idempotency.
   */
  remaining: Set<string>;
  /** Called exactly once when all registered SIDs have reported an outcome. */
  onComplete: (codeRejected: number, total: number) => void;
  onProgress?: (completed: number, total: number) => void;
}

// Keyed by chatId.  Only one active /mass batch per chat at a time.
const massSaldoBatches = new Map<string, MassBatchEntry>();

/**
 * Opens a new batch for `chatId`.
 *
 * @param chatId   - Telegram chat the batch belongs to.
 * @param callSids - The exact Twilio CallSids launched by this /mass run.
 * @param onComplete - Called once, after every SID reports an outcome.
 */
export function registerMassBatch(
  chatId: string,
  callSids: string[],
  onComplete: (codeRejected: number, total: number) => void,
  onProgress?: (completed: number, total: number) => void,
): void {
  if (callSids.length === 0) return;
  massSaldoBatches.set(chatId, {
    total: callSids.length,
    pending: callSids.length,
    codeRejected: 0,
    remaining: new Set(callSids),
    onComplete,
    onProgress,
  });
}

/**
 * Records the terminal outcome of one call.
 *
 * — Ignored if `callSid` is not part of the registered batch (unrelated calls).
 * — Idempotent: only the first invocation per SID is counted.
 *
 * @param chatId     - Telegram chat the batch belongs to.
 * @param callSid    - Twilio CallSid (membership + deduplication key).
 * @param succeeded  - Whether the saldo was retrieved successfully.
 * @param failReason - The SM fail reason, if any (e.g. "code_rejected").
 */
export function notifyMassCallEnd(
  chatId: string,
  callSid: string,
  succeeded: boolean,
  failReason?: string,
): void {
  const batch = massSaldoBatches.get(chatId);
  if (!batch) return;

  // Ignore unknown SIDs (unrelated flows) and already-counted SIDs (duplicates).
  if (!batch.remaining.has(callSid)) return;
  batch.remaining.delete(callSid);

  batch.pending--;
  batch.onProgress?.(batch.total - batch.pending, batch.total);
  if (!succeeded && failReason === "code_rejected") {
    batch.codeRejected++;
  }

  if (batch.pending <= 0) {
    massSaldoBatches.delete(chatId);
    batch.onComplete(batch.codeRejected, batch.total);
  }
}
