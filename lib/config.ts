import { parse as parseYaml } from 'yaml';

/**
 * The watch reads `!secret name` (Home Assistant habit) as an alias for its
 * own `{{secrets.name}}` syntax; the editor parses it the same way.
 */
export const SECRET_TAG = {
  tag: '!secret',
  resolve: (v: string) => `{{secrets.${String(v).trim()}}}`,
};

function parse(yaml: string): Record<string, unknown> | null {
  try {
    const doc = parseYaml(yaml, { customTags: [SECRET_TAG] });
    return doc && typeof doc === 'object' && !Array.isArray(doc)
      ? (doc as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Secret names declared in the config's `secrets:` list. */
export function secretNamesOf(yaml: string): string[] {
  const secrets = parse(yaml)?.secrets;
  if (!Array.isArray(secrets)) return [];
  return secrets.filter((s): s is string => typeof s === 'string');
}

/** Secrets referenced by `tls.<host>.client_p12`: entered as a file upload. */
export function p12SecretNames(yaml: string): Set<string> {
  const tls = parse(yaml)?.tls as
    Record<string, { client_p12?: unknown }> | undefined;
  return new Set(
    Object.values(tls ?? {})
      .map((d) => d?.client_p12)
      .filter((v): v is string => typeof v === 'string' && v !== ''),
  );
}

/** The config's `title:`, used to name what the watch receives. */
export function titleOf(yaml: string): string | null {
  const title = parse(yaml)?.title;
  return typeof title === 'string' && title ? title : null;
}
