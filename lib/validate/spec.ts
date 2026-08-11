/**
 * Field tables mirroring the watch's Kotlin config model. The watch parses
 * leniently and ignores unknown keys, so an unknown field is tolerated
 * (a warning here) while a missing required field fails the parse (an error
 * here).
 */

export type FieldKind =
  | 'string' // scalar, coerced to text by the watch (templatable)
  | 'number' // number, or a numeric string (lenient)
  | 'stringMap' // map of key to scalar (headers, vars)
  | 'stringList' // list of strings (then_refresh, secrets)
  | 'json' // free-form (body, data)
  | 'children'; // list of components

export type FieldSpec = { kind: FieldKind; required?: boolean };
export type ObjectSpec = Record<string, FieldSpec>;

/** Components, keyed by their `type:` value. `condition` is shared by all. */
export const COMPONENTS: Record<string, ObjectSpec> = {
  column: { children: { kind: 'children' } },
  row: { children: { kind: 'children' } },
  box: { children: { kind: 'children' } },
  text: {
    value: { kind: 'string' },
    size: { kind: 'number' },
    color: { kind: 'string' },
    icon: { kind: 'string' },
    icon_color: { kind: 'string' },
    icon_bg: { kind: 'string' },
  },
  spacer: { width: { kind: 'number' }, height: { kind: 'number' } },
  button: {
    label: { kind: 'string' },
    action: { kind: 'string' },
    long_action: { kind: 'string' },
    color: { kind: 'string' },
    size: { kind: 'number' },
    icon: { kind: 'string' },
    icon_color: { kind: 'string' },
    icon_bg: { kind: 'string' },
  },
  arc: {
    value: { kind: 'string', required: true },
    max: { kind: 'string' },
    color: { kind: 'string' },
    thickness: { kind: 'number' },
  },
  image: {
    url: { kind: 'string' },
    headers: { kind: 'stringMap' },
    height: { kind: 'number' },
    width: { kind: 'number' },
    refresh: { kind: 'number' },
  },
  slider: {
    source: { kind: 'string' },
    value: { kind: 'string' },
    min: { kind: 'number' },
    max: { kind: 'number' },
    step: { kind: 'number' },
    action: { kind: 'string' },
    param: { kind: 'string' },
  },
  graph: {
    source: { kind: 'string', required: true },
    path: { kind: 'string' },
    height: { kind: 'number' },
    color: { kind: 'string' },
  },
  mic: { connector: { kind: 'string' }, size: { kind: 'number' } },
  toggle: {
    label: { kind: 'string' },
    value: { kind: 'string' },
    on: { kind: 'string' },
    action: { kind: 'string' },
    icon: { kind: 'string' },
    icon_color: { kind: 'string' },
    icon_bg: { kind: 'string' },
  },
  stepper: {
    label: { kind: 'string' },
    value: { kind: 'string' },
    min: { kind: 'number' },
    max: { kind: 'number' },
    step: { kind: 'number' },
    action: { kind: 'string' },
    param: { kind: 'string' },
    unit: { kind: 'string' },
  },
  input: {
    label: { kind: 'string' },
    action: { kind: 'string' },
    param: { kind: 'string' },
    icon: { kind: 'string' },
    icon_color: { kind: 'string' },
    icon_bg: { kind: 'string' },
  },
  voice: {
    label: { kind: 'string' },
    mode: { kind: 'string' },
    action: { kind: 'string' },
    param: { kind: 'string' },
    icon: { kind: 'string' },
    icon_color: { kind: 'string' },
    icon_bg: { kind: 'string' },
    size: { kind: 'number' },
    max_duration: { kind: 'number' },
    confirm: { kind: 'string' },
  },
};

/** Voice widget modes. */
export const VOICE_MODES = new Set(['transcript', 'raw']);

export const CONTAINERS = new Set(['column', 'row', 'box']);

/** Actions, keyed by `type:` (`http` is the default when absent). */
export const ACTIONS: Record<string, ObjectSpec> = {
  http: {
    method: { kind: 'string' },
    url: { kind: 'string', required: true },
    headers: { kind: 'stringMap' },
    body: { kind: 'json' },
    then_refresh: { kind: 'stringList' },
  },
  atv: {
    connector: { kind: 'string' },
    key: { kind: 'string' },
    app_link: { kind: 'string' },
    then_refresh: { kind: 'stringList' },
  },
  ha: {
    connector: { kind: 'string' },
    service: { kind: 'string', required: true },
    data: { kind: 'json' },
    then_refresh: { kind: 'stringList' },
  },
};

/** Action type aliases accepted by the watch. */
export const ACTION_TYPE_ALIASES: Record<string, string> = {
  http: 'http',
  atv: 'atv',
  ha: 'ha',
  home_assistant: 'ha',
};

export const CONNECTOR: ObjectSpec = {
  type: { kind: 'string', required: true },
  url: { kind: 'string' },
  token: { kind: 'string' },
};
export const CONNECTOR_TYPES = new Set(['atv', 'home_assistant']);

export const SOURCE: ObjectSpec = {
  url: { kind: 'string' },
  headers: { kind: 'stringMap' },
  refresh: { kind: 'number' },
  entity: { kind: 'string' },
  connector: { kind: 'string' },
  method: { kind: 'string' },
  body: { kind: 'json' },
  extract: { kind: 'stringMap' },
};

export const SCREEN: ObjectSpec = {
  id: { kind: 'string', required: true },
  label: { kind: 'string' },
  root: { kind: 'json', required: true }, // a component, checked by the walker
};

export const TILE: ObjectSpec = {
  id: { kind: 'string', required: true },
  label: { kind: 'string' },
  root: { kind: 'json' },
  screen: { kind: 'string' },
};

export const COMPLICATION: ObjectSpec = {
  id: { kind: 'string', required: true },
  label: { kind: 'string' },
  type: { kind: 'string' },
  value: { kind: 'string' },
  title: { kind: 'string' },
  icon: { kind: 'string' },
  screen: { kind: 'string' },
  min: { kind: 'number' },
  max: { kind: 'number' },
};
export const COMPLICATION_TYPES = new Set([
  'short_text',
  'ranged_value',
  'monochromatic_image',
]);

export const TLS: ObjectSpec = {
  ca: { kind: 'string' },
  client_p12: { kind: 'string' },
};

/** Known top-level keys. `title` is ignored by the watch but accepted here. */
export const ROOT_KEYS = new Set([
  'title',
  'vars',
  'secrets',
  'connectors',
  'sources',
  'actions',
  'tiles',
  'screens',
  'tls',
  'version',
  'complications',
]);

export const SECRET_NAME = /^[A-Za-z_]\w*$/;
export const HA_SERVICE = /^\w+\.\w+$/;
