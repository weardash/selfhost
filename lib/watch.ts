import { channelId, deriveKey, normalizeCode, open, seal } from '@/lib/crypto';

/**
 * Session and network layer for talking to a paired watch. The key never
 * leaves the browser; the relay only carries encrypted boxes.
 */

export type Hello = { name?: string; secretsSet?: string[]; yaml?: string };

export type Session = {
  key: Uint8Array;
  channel: string;
  watchName: string;
  watchSecrets: Set<string>;
};

export class SessionExpiredError extends Error {}
export class CodeNotFoundError extends Error {}
/** The channel exists but another editor already consumed its hello. */
export class CodeAlreadyUsedError extends Error {}

/** Derive the key from the code, read the watch's hello, acknowledge. */
export async function pairWithWatch(
  code: string,
): Promise<{ session: Session; hello: Hello }> {
  const normalized = normalizeCode(code);
  const key = await deriveKey(normalized);
  const channel = await channelId(normalized);

  const res = await fetch(`/api/relay/${channel}/up`);
  // 404: no channel behind this code. 204: the channel is alive but its hello
  // was already taken, so another editor holds this code.
  if (res.status === 404) throw new CodeNotFoundError();
  if (res.status === 204) throw new CodeAlreadyUsedError();
  if (!res.ok) throw new Error(`relay HTTP ${res.status}`);
  const { box } = await res.json();
  const hello = (await open(key, box)) as Hello;

  // The ack tells the watch an editor is connected and extends the session.
  await fetch(`/api/relay/${channel}/ack`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ box: await seal(key, { t: 'ack' }) }),
  });

  return {
    session: {
      key,
      channel,
      watchName: hello.name ?? 'Watch',
      watchSecrets: new Set(hello.secretsSet ?? []),
    },
    hello,
  };
}

/** Encrypt and send a config (plus optional secret values) to the watch. */
export async function sendConfig(
  session: Session,
  payload: {
    yaml: string;
    configName: string;
    secrets?: Record<string, string>;
  },
): Promise<void> {
  const res = await fetch(`/api/relay/${session.channel}/down`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ box: await seal(session.key, payload) }),
  });
  if (res.status === 410) throw new SessionExpiredError();
  if (!res.ok) {
    const reason = await res
      .json()
      .then((b: { error?: string }) => b?.error)
      .catch(() => null);
    throw new Error(reason ?? `relay HTTP ${res.status}`);
  }
}

/** Drops empty values and trims the rest — an accidental space is never a secret. */
export function trimSecrets(
  values: Record<string, string>,
): Record<string, string> {
  return Object.fromEntries(
    Object.entries(values)
      .map(([k, v]) => [k, v.trim()] as const)
      .filter(([, v]) => v !== ''),
  );
}

/**
 * Secret values containing non-ASCII characters. A typographic dash pasted
 * from a document makes the Authorization header invalid on the watch,
 * silently — better to ask before sending.
 */
export function suspiciousSecrets(secrets: Record<string, string>): string[] {
  return Object.entries(secrets)
    .filter(([, v]) => /[^\x20-\x7e]/.test(v))
    .map(([k]) => k);
}

/**
 * After applying a payload the watch posts a receipt in the `up` slot.
 * Returns true when it arrives, false after ~16 s without one.
 */
export async function awaitReceipt(session: Session): Promise<boolean> {
  for (let i = 0; i < 8; i++) {
    await new Promise((r) => setTimeout(r, 2000));
    try {
      const res = await fetch(`/api/relay/${session.channel}/up`);
      // The channel is gone: nothing will ever arrive, say so now.
      if (res.status === 404) return false;
      if (res.status === 204) continue; // not applied yet
      if (res.ok) {
        const { box } = await res.json();
        await open(session.key, box);
        return true;
      }
    } catch {
      // network hiccup: keep polling
    }
  }
  return false;
}
