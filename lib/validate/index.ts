import { LineCounter, parseDocument } from 'yaml';
import {
  ACTIONS,
  ACTION_TYPE_ALIASES,
  COMPONENTS,
  CONNECTOR,
  CONNECTOR_TYPES,
  CONTAINERS,
  FieldSpec,
  HA_SERVICE,
  ObjectSpec,
  ROOT_KEYS,
  SCREEN,
  SECRET_NAME,
  SOURCE,
  TILE,
  TLS,
  VOICE_MODES,
  COMPLICATION,
  COMPLICATION_TYPES,
} from './spec';
import { conditionRefs, newRefs, templateRefs } from './expr';

export type Issue = {
  severity: 'error' | 'warning';
  path: string;
  message: string;
  line?: number;
};

export type ValidationResult = {
  issues: Issue[];
  errors: Issue[];
  warnings: Issue[];
};

type Path = (string | number)[];

// `token: !secret ha_token` (Home Assistant syntax) maps to
// "{{secrets.ha_token}}", the same mapping the watch parser applies.
const SECRET_TAG = {
  tag: '!secret',
  resolve: (value: string) => `{{secrets.${String(value).trim()}}}`,
};

const HTTP_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

const FORMAT_VERSION = 1;

// Engine built-in roots, never sources to declare. `req` is injected with
// the response metadata of every source, so a source of that name would be
// shadowed and unreadable.
const BUILTIN_ROOTS = new Set(['is_tile', 'req']);

const scalar = (v: unknown): v is string | number | boolean =>
  ['string', 'number', 'boolean'].includes(typeof v);

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v);

/**
 * Shared state of one validation run: how to report, and everything the
 * sections learn from the config (declared names, references used) that the
 * final reference pass checks in one place.
 */
type Ctx = {
  error(path: Path, message: string): void;
  warning(path: Path, message: string): void;
  /** Records the roots and secrets referenced by a templated string. */
  collect(text: string, path: Path, isCondition?: boolean): void;

  // Declared by the config, filled in as sections run.
  vars: Record<string, unknown>;
  secrets: string[];
  connectorTypes: Map<string, string>;
  sourceNames: Set<string>;
  actionNames: Set<string>;
  screenIds: Set<string>;

  // References found along the way, resolved by the reference pass.
  actionUses: { name: string; path: Path }[];
  explicitSourceUses: { name: string; path: Path }[];
  micConnectorUses: { name: string | undefined; path: Path }[];
  rootUses: { name: string; path: Path }[];
  secretUses: { name: string; path: Path }[];
  needsHaConnector: Path | null;
  needsAtvConnector: Path | null;
};

const hasConnectorOfType = (ctx: Ctx, t: string) =>
  [...ctx.connectorTypes.values()].includes(t);

/**
 * Validates a YAML/JSON config exactly as the watch will read it: errors mean
 * the watch would fail to parse or the element could never work; warnings are
 * tolerated but probably unintended.
 */
export function validateConfig(text: string): ValidationResult {
  const issues: Issue[] = [];
  const lc = new LineCounter();
  const doc = parseDocument(text, {
    lineCounter: lc,
    customTags: [SECRET_TAG],
  });

  const lineOf = (path: Path): number | undefined => {
    try {
      const node = path.length
        ? (doc.getIn(path, true) as
            { range?: [number, number, number] } | undefined)
        : (doc.contents as { range?: [number, number, number] } | null);
      const offset = node?.range?.[0];
      return offset === undefined ? undefined : lc.linePos(offset).line;
    } catch {
      return undefined;
    }
  };

  const report = (severity: Issue['severity'], path: Path, message: string) => {
    issues.push({
      severity,
      path: path
        .map((p) => (typeof p === 'number' ? `[${p}]` : p))
        .join('.')
        .replace(/\.\[/g, '['),
      message,
      line: lineOf(path) ?? lineOf(path.slice(0, -1)),
    });
  };

  for (const e of doc.errors) {
    issues.push({
      severity: 'error',
      path: '',
      message: `YAML: ${e.message.split('\n')[0]}`,
      line: e.pos?.[0] !== undefined ? lc.linePos(e.pos[0]).line : undefined,
    });
  }
  if (doc.errors.length) return finish(issues);

  const data = doc.toJS() as unknown;
  if (!isPlainObject(data)) {
    issues.push({
      severity: 'error',
      path: '',
      message: 'the config must be a YAML object (screens, sources…)',
      line: 1,
    });
    return finish(issues);
  }
  const cfg = data;

  const ctx: Ctx = {
    error: (path, message) => report('error', path, message),
    warning: (path, message) => report('warning', path, message),
    collect(text, path, isCondition = false) {
      const r = newRefs();
      if (isCondition) conditionRefs(text, r);
      else templateRefs(text, r);
      r.roots.forEach((name) => ctx.rootUses.push({ name, path }));
      r.secrets.forEach((name) => ctx.secretUses.push({ name, path }));
    },
    vars: {},
    secrets: [],
    connectorTypes: new Map(),
    sourceNames: new Set(),
    actionNames: new Set(),
    screenIds: new Set(),
    actionUses: [],
    explicitSourceUses: [],
    micConnectorUses: [],
    rootUses: [],
    secretUses: [],
    needsHaConnector: null,
    needsAtvConnector: null,
  };

  checkTopLevel(ctx, cfg);
  checkConnectors(ctx, cfg);
  checkSources(ctx, cfg);
  checkActions(ctx, cfg);
  checkTls(ctx, cfg);
  checkScreens(ctx, cfg);
  checkTiles(ctx, cfg);
  checkComplications(ctx, cfg);
  referencePass(ctx);

  return finish(issues);
}

// ---------- fields ----------

function checkField(ctx: Ctx, value: unknown, spec: FieldSpec, path: Path) {
  switch (spec.kind) {
    case 'string':
      if (!scalar(value)) ctx.error(path, 'expected a text value');
      else if (typeof value === 'string') ctx.collect(value, path);
      break;
    case 'number':
      if (
        typeof value !== 'number' &&
        !(
          typeof value === 'string' &&
          value.trim() !== '' &&
          !isNaN(Number(value))
        )
      ) {
        ctx.error(path, 'expected a number');
      }
      break;
    case 'stringMap':
      if (!isPlainObject(value)) {
        ctx.error(path, 'expected a map of text values');
      } else {
        for (const [k, v] of Object.entries(value)) {
          if (!scalar(v)) ctx.error([...path, k], 'expected a text value');
          else if (typeof v === 'string') ctx.collect(v, [...path, k]);
        }
      }
      break;
    case 'stringList':
      if (!Array.isArray(value)) ctx.error(path, 'expected a list of names');
      else
        value.forEach((v, i) => {
          if (typeof v !== 'string') ctx.error([...path, i], 'expected a name');
        });
      break;
    case 'json':
      walkJsonStrings(ctx, value, path);
      break;
    case 'children':
      break; // handled by the component walker
  }
}

function walkJsonStrings(ctx: Ctx, v: unknown, path: Path) {
  if (typeof v === 'string') ctx.collect(v, path);
  else if (Array.isArray(v))
    v.forEach((x, i) => walkJsonStrings(ctx, x, [...path, i]));
  else if (v && typeof v === 'object')
    Object.entries(v as Record<string, unknown>).forEach(([k, x]) =>
      walkJsonStrings(ctx, x, [...path, k]),
    );
}

function checkObject(
  ctx: Ctx,
  obj: Record<string, unknown>,
  spec: ObjectSpec,
  path: Path,
  what: string,
  extraKnown: Set<string> = new Set(),
) {
  for (const [field, fspec] of Object.entries(spec)) {
    const v = obj[field];
    if (v === undefined || v === null) {
      if (fspec.required)
        ctx.error(path, `${what}: missing required field \`${field}\``);
      continue;
    }
    checkField(ctx, v, fspec, [...path, field]);
  }
  for (const key of Object.keys(obj)) {
    if (!(key in spec) && !extraKnown.has(key)) {
      ctx.warning(
        [...path, key],
        `unknown field \`${key}\` (ignored by the watch)`,
      );
    }
  }
}

// ---------- components ----------

function walkComponent(ctx: Ctx, node: unknown, path: Path) {
  if (!isPlainObject(node)) {
    ctx.error(path, 'a component must be an object with a `type`');
    return;
  }
  const c = node;
  const type = c.type;
  if (typeof type !== 'string' || !type) {
    ctx.error(path, 'component: missing `type`');
    return;
  }
  const spec = COMPONENTS[type];
  if (!spec) {
    ctx.error(
      [...path, 'type'],
      `unknown component type \`${type}\` (the watch would render nothing here)`,
    );
    return;
  }
  checkObject(
    ctx,
    c,
    spec,
    path,
    `\`${type}\``,
    new Set(['type', 'condition']),
  );

  if (typeof c.condition === 'string')
    ctx.collect(c.condition, [...path, 'condition'], true);
  else if (c.condition !== undefined && c.condition !== null)
    ctx.error([...path, 'condition'], 'expected a text expression');

  if (CONTAINERS.has(type)) {
    const children = c.children;
    if (children !== undefined) {
      if (!Array.isArray(children)) {
        ctx.error([...path, 'children'], 'expected a list of components');
      } else {
        children.forEach((child, i) =>
          walkComponent(ctx, child, [...path, 'children', i]),
        );
      }
    }
  } else if (c.children !== undefined) {
    ctx.warning(
      [...path, 'children'],
      `\`${type}\` has no children (ignored by the watch)`,
    );
  }

  // References carried by the component
  if (typeof c.action === 'string' && c.action)
    ctx.actionUses.push({ name: c.action, path: [...path, 'action'] });
  if (typeof c.long_action === 'string' && c.long_action)
    ctx.actionUses.push({
      name: c.long_action,
      path: [...path, 'long_action'],
    });
  if (
    (type === 'slider' || type === 'graph') &&
    typeof c.source === 'string' &&
    c.source
  )
    ctx.explicitSourceUses.push({ name: c.source, path: [...path, 'source'] });
  if (type === 'mic')
    ctx.micConnectorUses.push({
      name: typeof c.connector === 'string' ? c.connector : undefined,
      path,
    });
  if (type === 'slider' && !(c.action && c.param))
    ctx.warning(path, 'slider without `action` + `param` is display-only');
  if (type === 'button' && !c.action)
    ctx.warning(path, 'button without `action` does nothing');
  if (type === 'toggle') {
    if (!c.action) ctx.warning(path, 'toggle without `action` does nothing');
    if (!c.value)
      ctx.warning(path, "toggle without `value` can't show its state");
  }
  if (type === 'stepper' && !(c.action && c.param))
    ctx.warning(path, 'stepper without `action` + `param` is display-only');
  if (type === 'input' && !c.action)
    ctx.warning(path, 'input without `action` does nothing');
  if (type === 'voice') {
    if (!c.action) ctx.warning(path, 'voice without `action` does nothing');
    if (typeof c.mode === 'string' && !VOICE_MODES.has(c.mode)) {
      ctx.error([...path, 'mode'], 'expected `transcript` or `raw`');
    }
    if (typeof c.max_duration === 'number' && c.max_duration > 60) {
      ctx.warning(
        [...path, 'max_duration'],
        'very long capture — the watch buffers it all in memory',
      );
    }
  }
}

// ---------- top level ----------

function checkTopLevel(ctx: Ctx, cfg: Record<string, unknown>) {
  for (const key of Object.keys(cfg)) {
    if (!ROOT_KEYS.has(key))
      ctx.warning(
        [key],
        `unknown top-level key \`${key}\` (ignored by the watch)`,
      );
  }

  ctx.vars = isPlainObject(cfg.vars) ? cfg.vars : {};
  if (cfg.vars !== undefined)
    checkField(ctx, cfg.vars, { kind: 'stringMap' }, ['vars']);

  if (cfg.version !== undefined) {
    if (
      typeof cfg.version !== 'number' ||
      !Number.isInteger(cfg.version) ||
      cfg.version < 1
    ) {
      ctx.error(
        ['version'],
        'expected a positive integer (current format version: 1)',
      );
    } else if (cfg.version > FORMAT_VERSION) {
      ctx.warning(
        ['version'],
        `this config declares format version ${cfg.version} — this editor knows version ${FORMAT_VERSION}; newer fields may be ignored`,
      );
    }
  }

  if (cfg.secrets !== undefined) {
    if (!Array.isArray(cfg.secrets))
      ctx.error(['secrets'], 'expected a list of secret names');
    else
      cfg.secrets.forEach((s, i) => {
        if (typeof s !== 'string' || !SECRET_NAME.test(s))
          ctx.error(['secrets', i], 'secret names use letters, digits and `_`');
        else ctx.secrets.push(s);
      });
  }
}

function checkConnectors(ctx: Ctx, cfg: Record<string, unknown>) {
  if (cfg.connectors === undefined) return;
  const connectors = cfg.connectors;
  if (!isPlainObject(connectors)) {
    ctx.error(['connectors'], 'expected a map of connectors');
    return;
  }
  for (const [name, def] of Object.entries(connectors)) {
    const path: Path = ['connectors', name];
    if (!isPlainObject(def)) {
      ctx.error(path, 'expected a connector object with a `type`');
      continue;
    }
    checkObject(ctx, def, CONNECTOR, path, 'connector');
    if (typeof def.type === 'string') {
      ctx.connectorTypes.set(name, def.type);
      if (!CONNECTOR_TYPES.has(def.type))
        ctx.warning(
          [...path, 'type'],
          `unknown connector type \`${def.type}\` (never used by the watch)`,
        );
    }
  }
}

function checkSources(ctx: Ctx, cfg: Record<string, unknown>) {
  if (cfg.sources === undefined) return;
  const sources = cfg.sources;
  if (!isPlainObject(sources)) {
    ctx.error(['sources'], 'expected a map of sources');
    return;
  }
  for (const [name, def] of Object.entries(sources)) {
    ctx.sourceNames.add(name);
    const path: Path = ['sources', name];
    if (!isPlainObject(def)) {
      ctx.error(path, 'expected a source object (`url:` or `entity:`)');
      continue;
    }
    checkObject(ctx, def, SOURCE, path, 'source');
    if (!def.url && !def.entity)
      ctx.error(path, 'a source needs `url` or `entity`');
    if (
      def.entity &&
      ctx.needsHaConnector === null &&
      !hasConnectorOfType(ctx, 'home_assistant')
    )
      ctx.needsHaConnector = path;
    if (
      typeof def.connector === 'string' &&
      def.connector &&
      !ctx.connectorTypes.has(def.connector)
    )
      ctx.warning(
        [...path, 'connector'],
        `unknown connector \`${def.connector}\` (falls back to the first home_assistant one)`,
      );
    if (
      typeof def.method === 'string' &&
      def.method &&
      !HTTP_METHODS.has(def.method.toUpperCase())
    )
      ctx.error(
        [...path, 'method'],
        `expected one of ${[...HTTP_METHODS].join(', ')}`,
      );
    // A pattern that does not compile would silently yield nothing on the
    // watch: better to say so here, where the author can still see it.
    for (const [key, pattern] of Object.entries(
      (def.extract ?? {}) as Record<string, unknown>,
    )) {
      if (typeof pattern !== 'string') continue;
      try {
        // The watch runs Java regexes, which accept leading inline
        // modifiers like `(?m)`. JavaScript spells those as flags and
        // would reject them, so they are peeled off before the syntax
        // check — everything after them is the same dialect.
        new RegExp(pattern.replace(/^\(\?[imsux]+\)/, ''));
      } catch (e) {
        ctx.error(
          [...path, 'extract', key],
          `invalid pattern: ${(e as Error).message}`,
        );
      }
    }
  }
}

function checkActions(ctx: Ctx, cfg: Record<string, unknown>) {
  if (cfg.actions === undefined) return;
  const actions = cfg.actions;
  if (!isPlainObject(actions)) {
    ctx.error(['actions'], 'expected a map of actions');
    return;
  }
  for (const [name, def] of Object.entries(actions)) {
    ctx.actionNames.add(name);
    const path: Path = ['actions', name];
    if (!isPlainObject(def)) {
      ctx.error(path, 'expected an action object');
      continue;
    }
    const rawType = def.type === undefined ? 'http' : def.type;
    if (typeof rawType !== 'string' || !(rawType in ACTION_TYPE_ALIASES)) {
      ctx.error(
        [...path, 'type'],
        `unknown action type \`${String(rawType)}\` (the watch would ignore this action)`,
      );
      continue;
    }
    const kind = ACTION_TYPE_ALIASES[rawType];
    checkObject(
      ctx,
      def,
      ACTIONS[kind],
      path,
      `\`${name}\``,
      new Set(['type']),
    );

    if (kind === 'atv') {
      if (!def.key && !def.app_link)
        ctx.error(path, 'an `atv` action needs `key` or `app_link`');
      if (ctx.needsAtvConnector === null && !hasConnectorOfType(ctx, 'atv'))
        ctx.needsAtvConnector = path;
      if (
        typeof def.connector === 'string' &&
        def.connector &&
        !ctx.connectorTypes.has(def.connector)
      )
        ctx.warning(
          [...path, 'connector'],
          `unknown connector \`${def.connector}\` (falls back to the first atv one)`,
        );
    }
    if (kind === 'ha') {
      if (typeof def.service === 'string' && !HA_SERVICE.test(def.service))
        ctx.error(
          [...path, 'service'],
          'expected `domain.service` (e.g. `fan.set_percentage`)',
        );
      if (
        ctx.needsHaConnector === null &&
        !hasConnectorOfType(ctx, 'home_assistant')
      )
        ctx.needsHaConnector = path;
    }
    const tr = def.then_refresh;
    if (Array.isArray(tr))
      tr.forEach((s, i) => {
        if (typeof s === 'string' && !ctx.sourceNames.has(s))
          ctx.error([...path, 'then_refresh', i], `unknown source \`${s}\``);
      });
  }
}

// ---------- tls ----------

function checkTls(ctx: Ctx, cfg: Record<string, unknown>) {
  if (cfg.tls === undefined) return;
  const tls = cfg.tls;
  if (!isPlainObject(tls)) {
    ctx.error(['tls'], 'expected a map of hosts');
    return;
  }
  for (const [host, def] of Object.entries(tls)) {
    const path: Path = ['tls', host];
    if (/[/:]/.test(host)) {
      ctx.warning(
        path,
        'the key should be a bare hostname (no scheme, no port)',
      );
    }
    if (host !== host.toLowerCase()) {
      ctx.warning(
        path,
        'hostnames are matched in lowercase — write it lowercase',
      );
    }
    if (!isPlainObject(def)) {
      ctx.error(path, 'expected an object (`ca:` and/or `client_p12:`)');
      continue;
    }
    checkObject(ctx, def, TLS, path, 'tls');
    if (!def.ca && !def.client_p12) {
      ctx.warning(
        path,
        'empty tls entry — declare `ca:` (PEM) and/or `client_p12:` (secret name)',
      );
    }
    if (typeof def.ca === 'string' && !def.ca.includes('BEGIN CERTIFICATE')) {
      ctx.error(
        [...path, 'ca'],
        'expected PEM content (-----BEGIN CERTIFICATE-----)',
      );
    }
    if (
      typeof def.client_p12 === 'string' &&
      def.client_p12 &&
      !ctx.secrets.includes(def.client_p12)
    ) {
      ctx.warning(
        [...path, 'client_p12'],
        `\`${def.client_p12}\` is not listed in \`secrets:\` (it will not appear in the Secrets panels)`,
      );
    }
  }
}

// ---------- screens & tiles ----------

function checkScreens(ctx: Ctx, cfg: Record<string, unknown>) {
  if (cfg.screens !== undefined && !Array.isArray(cfg.screens)) {
    ctx.error(['screens'], 'expected a list of screens');
  }
  const screens = Array.isArray(cfg.screens) ? cfg.screens : [];
  screens.forEach((s, i) => {
    const path: Path = ['screens', i];
    if (!isPlainObject(s)) {
      ctx.error(path, 'expected a screen object (`id` + `root`)');
      return;
    }
    checkObject(ctx, s, SCREEN, path, 'screen');
    if (typeof s.id === 'string' && s.id) {
      if (ctx.screenIds.has(s.id))
        ctx.error([...path, 'id'], `duplicate screen id \`${s.id}\``);
      ctx.screenIds.add(s.id);
    }
    if (s.root !== undefined && s.root !== null)
      walkComponent(ctx, s.root, [...path, 'root']);
  });
  if (screens.length === 0)
    ctx.warning(
      ['screens'],
      'no screens — the watch will have nothing to show',
    );
}

function checkTiles(ctx: Ctx, cfg: Record<string, unknown>) {
  if (cfg.tiles !== undefined && !Array.isArray(cfg.tiles)) {
    ctx.error(['tiles'], 'expected a list of tiles');
  }
  const tiles = Array.isArray(cfg.tiles) ? cfg.tiles : [];
  const tileIds = new Set<string>();
  tiles.forEach((t, i) => {
    const path: Path = ['tiles', i];
    if (!isPlainObject(t)) {
      ctx.error(path, 'expected a tile object (`id` + `root` or `screen`)');
      return;
    }
    checkObject(ctx, t, TILE, path, 'tile');
    if (typeof t.id === 'string' && t.id) {
      if (tileIds.has(t.id))
        ctx.error([...path, 'id'], `duplicate tile id \`${t.id}\``);
      tileIds.add(t.id);
    }
    if (!t.root && !t.screen)
      ctx.error(path, 'a tile needs `root` or `screen`');
    if (
      typeof t.screen === 'string' &&
      t.screen &&
      !ctx.screenIds.has(t.screen)
    )
      ctx.error([...path, 'screen'], `unknown screen \`${t.screen}\``);
    if (t.root !== undefined && t.root !== null)
      walkComponent(ctx, t.root, [...path, 'root']);
  });
}

// ---------- complications ----------

function checkComplications(ctx: Ctx, cfg: Record<string, unknown>) {
  if (cfg.complications !== undefined && !Array.isArray(cfg.complications)) {
    ctx.error(['complications'], 'expected a list of complications');
  }
  const complications = Array.isArray(cfg.complications)
    ? cfg.complications
    : [];
  const complicationIds = new Set<string>();
  complications.forEach((comp, i) => {
    const path: Path = ['complications', i];
    if (!isPlainObject(comp)) {
      ctx.error(path, 'expected a complication object (`id` + `value`)');
      return;
    }
    checkObject(ctx, comp, COMPLICATION, path, 'complication');
    if (typeof comp.id === 'string' && comp.id) {
      if (complicationIds.has(comp.id))
        ctx.error([...path, 'id'], `duplicate complication id \`${comp.id}\``);
      complicationIds.add(comp.id);
    }
    if (typeof comp.type === 'string' && !COMPLICATION_TYPES.has(comp.type)) {
      ctx.error(
        [...path, 'type'],
        'expected `short_text`, `ranged_value` or `monochromatic_image`',
      );
    }
    if (!comp.value && comp.type !== 'monochromatic_image') {
      ctx.warning(path, 'complication without `value` shows nothing');
    }
    if (
      typeof comp.screen === 'string' &&
      comp.screen &&
      !ctx.screenIds.has(comp.screen)
    ) {
      ctx.error([...path, 'screen'], `unknown screen \`${comp.screen}\``);
    }
  });
}

// ---------- reference pass ----------

function referencePass(ctx: Ctx) {
  for (const use of ctx.actionUses) {
    if (!ctx.actionNames.has(use.name))
      ctx.error(use.path, `unknown action \`${use.name}\``);
  }
  for (const use of ctx.explicitSourceUses) {
    if (!ctx.sourceNames.has(use.name))
      ctx.error(use.path, `unknown source \`${use.name}\``);
  }
  for (const use of ctx.micConnectorUses) {
    if (use.name && !ctx.connectorTypes.has(use.name))
      ctx.warning(
        use.path,
        `unknown connector \`${use.name}\` (falls back to the first atv one)`,
      );
    if (!hasConnectorOfType(ctx, 'atv'))
      ctx.warning(use.path, 'mic needs an `atv` connector — none is declared');
  }
  if (ctx.needsHaConnector)
    ctx.error(
      ctx.needsHaConnector,
      'uses Home Assistant sugar but no `home_assistant` connector is declared',
    );
  if (ctx.needsAtvConnector)
    ctx.error(
      ctx.needsAtvConnector,
      'uses an `atv` action but no `atv` connector is declared',
    );

  if (ctx.sourceNames.has('req')) {
    ctx.error(
      ['sources', 'req'],
      '`req` is reserved: it carries the response metadata of every source (`req.<source>.ok`)',
    );
  }
  const seenRootWarn = new Set<string>();
  for (const use of ctx.rootUses) {
    if (BUILTIN_ROOTS.has(use.name)) continue;
    if (
      !ctx.sourceNames.has(use.name) &&
      !(use.name in ctx.vars) &&
      !seenRootWarn.has(use.name)
    ) {
      seenRootWarn.add(use.name);
      ctx.warning(
        use.path,
        `\`{{ ${use.name}.… }}\` references a source that is not declared in \`sources:\``,
      );
    }
  }
  const seenSecretWarn = new Set<string>();
  for (const use of ctx.secretUses) {
    if (!ctx.secrets.includes(use.name) && !seenSecretWarn.has(use.name)) {
      seenSecretWarn.add(use.name);
      ctx.warning(
        use.path,
        `\`{{secrets.${use.name}}}\` is used but \`${use.name}\` is not listed in \`secrets:\` (it will not appear in the Secrets panels)`,
      );
    }
  }
}

function finish(issues: Issue[]): ValidationResult {
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  return { issues, errors, warnings };
}
