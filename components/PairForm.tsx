'use client';

import { useState } from 'react';
import { CODE_LENGTH, formatCode, normalizeCode } from '@/lib/crypto';

export default function PairForm({
  onConnect,
  busy,
  error,
  draftKept,
}: {
  onConnect: (code: string) => void;
  busy: boolean;
  error: string | null;
  draftKept: boolean;
}) {
  const [code, setCode] = useState('');
  const ready = normalizeCode(code).length >= CODE_LENGTH;

  return (
    <main className='wrap pair'>
      <h1>WearDash — self-hosted</h1>
      <p className='muted'>
        Open WearDash on the watch to get a one-time code. Everything you send
        is encrypted in this browser; this server only relays opaque boxes.
      </p>
      <input
        className='code'
        placeholder='···-···-···'
        maxLength={CODE_LENGTH + 2}
        value={code}
        autoFocus
        onChange={(e) =>
          setCode(
            formatCode(normalizeCode(e.target.value).slice(0, CODE_LENGTH)),
          )
        }
        onKeyDown={(e) => e.key === 'Enter' && ready && onConnect(code)}
        disabled={busy}
      />
      <button onClick={() => onConnect(code)} disabled={busy || !ready}>
        {busy ? 'Deriving key…' : 'Connect'}
      </button>
      {error && <p className='err'>{error}</p>}
      {draftKept && (
        <p className='muted'>Your draft is kept — reconnect to continue.</p>
      )}
    </main>
  );
}
