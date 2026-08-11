import { describe, expect, it } from 'vitest';
import { validateConfig } from './validate';
import { p12SecretNames, secretNamesOf, titleOf } from './config';
import { suspiciousSecrets, trimSecrets } from './watch';

const VALID = `
version: 1
title: Living room
sources:
  temp: { entity: sensor.living_room, refresh: 60 }
connectors:
  ha: { type: home_assistant, url: "https://ha.local:8123", token: ha_token }
secrets: [ha_token]
tls:
  ha.local: { client_p12: ha_p12 }
screens:
  - id: home
    root:
      type: column
      children:
        - { type: text, value: "{{ round(temp.state, 1) }} °C" }
`;

describe('validateConfig', () => {
  it('accepts a valid config', () => {
    expect(validateConfig(VALID).errors).toEqual([]);
  });

  it('rejects a reference to an unknown action', () => {
    const { errors } = validateConfig(`
screens:
  - id: home
    root: { type: button, label: Go, action: missing }
`);
    expect(errors.some((e) => e.message.includes('missing'))).toBe(true);
  });

  it('warns when the config declares a newer format version', () => {
    const { warnings } = validateConfig('version: 2\nscreens: []\n');
    expect(warnings.some((w) => w.message.includes('version'))).toBe(true);
  });
});

describe('config helpers', () => {
  it('reads declared secrets, p12 names and the title', () => {
    expect(secretNamesOf(VALID)).toEqual(['ha_token']);
    expect([...p12SecretNames(VALID)]).toEqual(['ha_p12']);
    expect(titleOf(VALID)).toBe('Living room');
  });

  it('stays quiet on broken YAML', () => {
    expect(secretNamesOf('{ nope')).toEqual([]);
    expect(titleOf('{ nope')).toBeNull();
  });
});

describe('secret hygiene', () => {
  it('trims values and drops empty ones', () => {
    expect(trimSecrets({ a: ' x ', b: '  ', c: '' })).toEqual({ a: 'x' });
  });

  it('flags non-ASCII values that would break HTTP headers', () => {
    expect(suspiciousSecrets({ good: 'abc-123', bad: 'abc–123' })).toEqual([
      'bad',
    ]);
  });
});
