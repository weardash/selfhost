'use client';

/** Reads a .p12 file as base64 (the format the watch stores). */
function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const bytes = new Uint8Array(reader.result as ArrayBuffer);
      let bin = '';
      bytes.forEach((b) => (bin += String.fromCharCode(b)));
      resolve(btoa(bin));
    };
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(file);
  });
}

export default function SecretsPanel({
  names,
  p12Names,
  watchSecrets,
  values,
  onChange,
}: {
  names: string[];
  p12Names: Set<string>;
  watchSecrets: Set<string>;
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  if (names.length === 0) return null;
  return (
    <section className='secrets'>
      <h2>Secrets</h2>
      <p className='muted'>
        Values are encrypted in the browser and stored only on the watch.
      </p>
      {names.map((name) => (
        <label key={name} className='secret'>
          <span>
            {name}{' '}
            <em className='muted'>
              {values[name]
                ? 'ready to send'
                : watchSecrets.has(name)
                  ? 'set on watch ✓'
                  : 'not set'}
            </em>
          </span>
          {p12Names.has(name) ? (
            <input
              type='file'
              accept='.p12,.pfx'
              onChange={async (e) => {
                const f = e.target.files?.[0];
                // Reset so picking the same file again fires a change event.
                e.target.value = '';
                if (!f) return;
                try {
                  onChange(name, await readFileAsBase64(f));
                } catch {
                  alert(`Could not read ${f.name}.`);
                }
              }}
            />
          ) : (
            <input
              type='password'
              autoComplete='new-password'
              placeholder={
                watchSecrets.has(name) ? 'leave empty to keep' : 'value'
              }
              value={values[name] ?? ''}
              onChange={(e) => onChange(name, e.target.value)}
            />
          )}
        </label>
      ))}
    </section>
  );
}
