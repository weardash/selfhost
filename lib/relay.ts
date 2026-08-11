/**
 * Pairing relay — stateless by design: channels live in memory only, boxes are
 * single-use, and a channel dies on TTL or explicit deletion. The server only
 * ever sees channel ids (a hash of the pairing code) and opaque base64.
 *
 * Lifecycle: the watch posts `up` (5 min TTL). The editor consumes `up` and
 * posts `ack` — the session is now established and the TTL extends to 30 min.
 * From there `down` is repeatable: each consumed payload frees the slot for
 * the next one (iterative editing without a new code), and any activity
 * extends the session. `ack`/`down` require an established session, so a send
 * to an expired or rotated channel fails explicitly instead of succeeding
 * into the void.
 */

export type RelaySlot = 'up' | 'down' | 'ack';

type Channel = {
  boxes: Partial<Record<RelaySlot, string>>;
  /** `up` was consumed by the editor: the session is established. */
  upTaken: boolean;
  expiresAt: number;
};

const TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 30 * 60 * 1000;
const MAX_CHANNELS = 1000;
const MAX_BOX_BYTES = 256 * 1024;
const ID_RE = /^[0-9a-f]{64}$/;

// Survives `next dev` hot reloads, same trick as the Prisma client.
const globalStore = globalThis as unknown as { __relay?: Map<string, Channel> };
const channels = (globalStore.__relay ??= new Map());

function sweep(now: number) {
  for (const [id, c] of channels) if (c.expiresAt <= now) channels.delete(id);
}

export type PutResult =
  'ok' | 'bad_id' | 'too_big' | 'full' | 'conflict' | 'no_session';

/** Store a box. One deposit per slot; `ack`/`down` require an established session. */
export function putBox(
  id: string,
  slot: RelaySlot,
  box: string,
  now = Date.now(),
): PutResult {
  sweep(now);
  if (!ID_RE.test(id)) return 'bad_id';
  if (Buffer.byteLength(box, 'utf8') > MAX_BOX_BYTES) return 'too_big';

  let channel = channels.get(id);
  if (slot === 'up') {
    if (!channel) {
      if (channels.size >= MAX_CHANNELS) return 'full';
      channel = { boxes: {}, upTaken: false, expiresAt: now + TTL_MS };
      channels.set(id, channel);
    }
    if (channel.boxes.up !== undefined) return 'conflict';
    channel.boxes.up = box;
    return 'ok';
  }

  // ack / down never create a channel — an established session is required.
  if (!channel || !channel.upTaken) return 'no_session';
  // An unconsumed `down` is overwritten (latest send wins); a re-sent `ack`
  // is idempotent. The editor never has to deal with a 409.
  channel.boxes[slot] = box;
  // Any session activity extends the editing window.
  channel.expiresAt = now + SESSION_TTL_MS;
  return 'ok';
}

export type TakeResult =
  | { status: 'ok'; box: string }
  /** Live channel, nothing waiting in that slot: the caller should poll again. */
  | { status: 'empty' }
  /** No such channel (never created, expired, or deleted): stop polling. */
  | { status: 'no_channel' }
  | { status: 'bad_id' };

/**
 * Read a box. Boxes are single-use but the channel survives: reading `up`
 * establishes the session, reading `down` frees the slot for the next send.
 */
export function takeBox(
  id: string,
  slot: RelaySlot,
  now = Date.now(),
): TakeResult {
  sweep(now);
  if (!ID_RE.test(id)) return { status: 'bad_id' };
  const channel = channels.get(id);
  // A dead channel and an empty slot are different answers: one means "give
  // up", the other "ask again in a moment".
  if (channel === undefined) return { status: 'no_channel' };
  const box = channel.boxes[slot];
  if (box === undefined) return { status: 'empty' };
  delete channel.boxes[slot];
  if (slot === 'up') channel.upTaken = true;
  if (slot === 'down') channel.expiresAt = now + SESSION_TTL_MS;
  return { status: 'ok', box };
}

/**
 * Explicit deletion by the watch when it abandons a code (new code, screen
 * closed, rotation): a still-connected editor gets a clean 410 instead of
 * sending into the void. Only the code holder knows the id.
 */
export function deleteChannel(id: string, now = Date.now()): boolean {
  sweep(now);
  if (!ID_RE.test(id)) return false;
  return channels.delete(id);
}

/** Tests only. */
export function _resetRelay() {
  channels.clear();
}
