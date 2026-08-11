'use client';

import { useEffect, useMemo, useState } from 'react';
import PairForm from '@/components/PairForm';
import SecretsPanel from '@/components/SecretsPanel';
import YamlEditor from '@/components/YamlEditor';
import { p12SecretNames, secretNamesOf, titleOf } from '@/lib/config';
import { validateConfig, type Issue } from '@/lib/validate';
import {
  awaitReceipt,
  CodeAlreadyUsedError,
  CodeNotFoundError,
  pairWithWatch,
  sendConfig,
  SessionExpiredError,
  suspiciousSecrets,
  trimSecrets,
  type Session,
} from '@/lib/watch';

export default function Page() {
  const [session, setSession] = useState<Session | null>(null);
  const [pairing, setPairing] = useState(false);
  const [yaml, setYaml] = useState('');
  const [dirty, setDirty] = useState(false);
  const [issues, setIssues] = useState<Issue[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!session || yaml.trim() === '') {
      setIssues([]);
      return;
    }
    const handle = setTimeout(
      () => setIssues(validateConfig(yaml).issues),
      400,
    );
    return () => clearTimeout(handle);
  }, [yaml, session]);

  const errorCount = issues.filter((i) => i.severity === 'error').length;
  const secretNames = useMemo(() => secretNamesOf(yaml), [yaml]);
  const p12Names = useMemo(() => p12SecretNames(yaml), [yaml]);

  async function connect(code: string) {
    setError(null);
    setStatus(null);
    setPairing(true);
    try {
      const { session: next, hello } = await pairWithWatch(code);
      setSession(next);
      // The watch's current config pre-fills the editor unless a draft exists.
      if (hello.yaml && !dirty) setYaml(hello.yaml);
    } catch (e) {
      if (e instanceof CodeNotFoundError) {
        setError(
          'No watch found for this code — check it, or generate a new one on the watch.',
        );
      } else if (e instanceof CodeAlreadyUsedError) {
        setError(
          'This code is already in use by another editor. Generate a new one on the watch.',
        );
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setPairing(false);
    }
  }

  async function send() {
    if (!session || errorCount > 0) return;
    setSending(true);
    setError(null);
    setStatus(null);
    try {
      const secrets = trimSecrets(values);
      // Non-ASCII in a pasted token breaks HTTP headers on the watch with no
      // visible error, so confirm before sending.
      const suspicious = suspiciousSecrets(secrets);
      if (
        suspicious.length > 0 &&
        !confirm(
          `${suspicious.join(', ')}: the value contains non-ASCII characters ` +
            `(smart dash, non-breaking space…) that break HTTP headers on ` +
            `the watch. Send anyway?`,
        )
      ) {
        setSending(false);
        return;
      }
      await sendConfig(session, {
        yaml,
        configName: titleOf(yaml) ?? 'Self-hosted config',
        ...(Object.keys(secrets).length > 0 ? { secrets } : {}),
      });
      setSession(
        (s) =>
          s && {
            ...s,
            watchSecrets: new Set([...s.watchSecrets, ...Object.keys(secrets)]),
          },
      );
      setValues({});
      setDirty(false);
      setStatus('Sent — waiting for the watch…');
      const applied = await awaitReceipt(session);
      if (applied) {
        setStatus('Applied on the watch ✓');
      } else {
        // Keep the draft dirty: a reconnect must not replace unapplied work
        // with the watch's previous config.
        setDirty(true);
        setStatus(
          'No confirmation from the watch — open WearDash on the watch and retry.',
        );
      }
    } catch (e) {
      if (e instanceof SessionExpiredError) {
        setSession(null);
        setDirty(true);
        setError(
          'The watch session expired — enter the fresh code shown on the watch (your draft is kept).',
        );
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setSending(false);
    }
  }

  if (!session) {
    return (
      <PairForm
        onConnect={connect}
        busy={pairing}
        error={error}
        draftKept={dirty && yaml !== ''}
      />
    );
  }

  return (
    <main className='wrap'>
      <header>
        <span className='pill'>● {session.watchName}</span>
        <button
          onClick={() => {
            setSession(null);
            setStatus(null);
            setError(null);
          }}
        >
          Reconnect
        </button>
        <button
          className='solid'
          onClick={send}
          disabled={sending || errorCount > 0 || yaml.trim() === ''}
        >
          {sending ? 'Sending…' : 'Send to watch'}
        </button>
      </header>
      {error && <p className='err'>{error}</p>}
      {status && <p className='ok'>{status}</p>}

      <YamlEditor
        yaml={yaml}
        issues={issues}
        onChange={(next) => {
          setYaml(next);
          setDirty(true);
          setStatus(null);
        }}
      />

      <SecretsPanel
        names={secretNames}
        p12Names={p12Names}
        watchSecrets={session.watchSecrets}
        values={values}
        onChange={(name, value) => setValues((v) => ({ ...v, [name]: value }))}
      />
    </main>
  );
}
