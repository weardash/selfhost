import { LineCounter, isAlias, isCollection, parseDocument, visit } from 'yaml';
import {
  ACTIONS,
  ACTION_TYPE_ALIASES,
  COMPONENTS,
  CONNECTOR,
  CONNECTOR_TYPES,
  CONTAINERS,
  DRAG_SLIDER_STYLES,
  ENUM_FIELDS,
  MAX_STEP_BUTTONS,
  SLIDER_VERTICAL,
  FETCH_MODES,
  MAX_DEBOUNCE_MS,
  OPEN_LINK,
  WIDGET_KEY,
  FieldSpec,
  HA_SERVICE,
  ObjectSpec,
  ROOT_KEYS,
  SCREEN,
  SECRET_NAME,
  SLIDER_HEIGHT,
  SLIDER_STYLE_HEIGHTS,
  SOURCE,
  STATE_VAR,
  TILE,
  TLS,
  VOICE_MODES,
  COMPLICATION,
  COMPLICATION_TYPES,
  ARC_DEFAULTS,
  ARC_SIZE,
  ARC_SWEEP,
  ARC_THICKNESS,
  LAUNCHER_SLOTS,
  MAX_EDGE_CONTROLS,
  MAX_RING_OPTIONS,
  MAX_SCREEN_DEPTH,
  MAX_TRACK_SEGMENTS,
  APP_ONLY_CONDITION,
  START_SCREENS,
  SWIPE_THRESHOLD,
  TILE_VERTICAL_MAX,
  TOP_TEXT_REACH,
  VALUE_CONTROLS,
  XY_SIZE,
  arcCovers,
  arcDots,
  arcSegments,
  arcsOverlap,
  isTrue,
  numberOr,
  trackSegments,
  type Arc,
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
// the response metadata of every source, `state` with the local variables
// written by `type: set` actions, and `control` with the current value of
// every control named by `key:`, so a source of any of these names would be
// shadowed and unreadable.
const BUILTIN_ROOTS = new Set(['is_tile', 'req', 'state', 'control']);

/** `control.<key>` in a template or a condition: group 1 is the key. */
const CONTROL_REF = /(?<![\w.'"])control\.([A-Za-z_]\w*)/g;

/**
 * What one component tree (a screen root, a tile root) shares while it is
 * walked: which screen owns it, its unconditional `curved_text` blocks, and
 * the arcs it draws on the screen edge (`placement: edge`).
 */
type Tree = {
  owner?: string;
  /** The root of a tile, not of a screen: the watch cannot open its controls alone. */
  tile?: boolean;
  curved: Path[];
  edges: { path: Path; arc: Arc; conditional: boolean }[];
};

/**
 * `tile_step` on a slider or an arc: the gap between two tappable segments
 * on a tile. It must cut the range into no more than `maxSegments`, or the
 * watch falls back to its own cut.
 */
function checkTileStep(
  ctx: Ctx,
  c: Record<string, unknown>,
  path: Path,
  maxSegments: number,
) {
  const tileStep = Number(c.tile_step);
  if (Number.isNaN(tileStep) || tileStep <= 0) {
    ctx.warning(
      [...path, 'tile_step'],
      'expected a positive number: the gap between two segments on a tile (ignored by the watch)',
    );
    return;
  }
  const min = numberOr(c.min, 0);
  const max = numberOr(c.max, 100);
  if (max <= min) return;
  const segments = Math.ceil((max - min) / tileStep - 1e-9);
  if (segments > maxSegments)
    ctx.warning(
      [...path, 'tile_step'],
      `\`tile_step\` would cut the range into ${segments} segments, more than the ${maxSegments} a tile can take: the watch cuts it its own way instead`,
    );
}

/**
 * On Apple Watch a tile is a widget, and a widget sets no value: there is
 * nothing for `tile_step` to cut.
 */
function appleTileStep(ctx: Ctx, path: Path) {
  ctx.warning(
    [...path, 'tile_step'],
    '`tile_step` has no effect on Apple Watch - a widget has no segments to tap: it shows the value, and the control is set in the app',
  );
}

/** Controls a tile cannot set: a tap opens them alone, in quick mode, when they have a `key`. */
const TAP_OPENS_TYPES = new Set(['range_slider', 'arc_range', 'xy_pad']);

/** Components whose `min`/`max` make a scale. */
const SCALED_TYPES = new Set([
  'slider',
  'range_slider',
  'stepper',
  'arc_slider',
  'arc_range',
]);

/**
 * `min` and `max` (or `x_min`/`x_max`, `y_min`/`y_max`) must leave room for
 * a value: the watch shows an empty scale otherwise, and a complication gauge
 * would be refused by the system.
 */
function checkScale(
  ctx: Ctx,
  c: Record<string, unknown>,
  path: Path,
  prefix = '',
) {
  const min = numberOr(c[`${prefix}min`], 0);
  const max = numberOr(c[`${prefix}max`], 100);
  if (max <= min)
    ctx.error(
      [...path, `${prefix}max`],
      `\`${prefix}max\` (${max}) must be above \`${prefix}min\` (${min})`,
    );
}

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
  /** The watch checked for; see [ValidateOptions]. */
  device: 'wear' | 'apple';
  /** Records the roots and secrets referenced by a templated string. */
  collect(text: string, path: Path, isCondition?: boolean): void;

  // Declared by the config, filled in as sections run.
  vars: Record<string, unknown>;
  secrets: string[];
  connectorTypes: Map<string, string>;
  sourceNames: Set<string>;
  actionNames: Set<string>;
  /** Actions of `type: set`: they take their value from the component. */
  setActions: Set<string>;
  screenIds: Set<string>;
  /** Screens by id: what a tile made of a screen, or an include, shows. */
  screens: Map<string, Record<string, unknown>>;

  // References found along the way, resolved by the reference pass.
  actionUses: { name: string; path: Path }[];
  /** `type: screen` includes; `owner` is the screen that contains them. */
  screenRefUses: { name: string; owner?: string; path: Path }[];
  screenIncludes: Map<string, Set<string>>;
  /** Components named by `key:`, with where each was first declared. */
  widgetKeys: Map<string, Path>;
  /** Among them, the keys of controls that hold a value (`control.<key>`). */
  valueKeys: Set<string>;
  /**
   * Keys declared in the root of a tile: `control.<key>` works there, but
   * the watch only opens (quick mode) a control declared in a screen.
   */
  tileKeys: Set<string>;
  /** Targets of `weardash://` links and of `complications[].widget`. */
  openUses: { kind: 'screen' | 'widget'; name: string; path: Path }[];
  explicitSourceUses: { name: string; path: Path }[];
  micConnectorUses: { name: string | undefined; path: Path }[];
  rootUses: { name: string; path: Path }[];
  /** `control.<key>` read by a template: the key must name a control. */
  controlUses: { name: string; path: Path }[];
  secretUses: { name: string; path: Path }[];
  needsHaConnector: Path | null;
  needsAtvConnector: Path | null;
  /** Names of the `atv` actions: an Apple Watch widget runs none of them. */
  atvActions: Set<string>;
};

const hasConnectorOfType = (ctx: Ctx, t: string) =>
  [...ctx.connectorTypes.values()].includes(t);

export type ValidateOptions = {
  /**
   * The watch the config is checked for. The notes that only concern Apple
   * Watch (its three tile and complication slots, its complication types,
   * what a Smart Stack widget keeps of a tile, the Android TV connector)
   * are raised for `apple` only; a Wear OS config is never nagged about them.
   */
  device?: 'wear' | 'apple';
};

/**
 * Validates a YAML/JSON config exactly as the watch will read it: errors mean
 * the watch would fail to parse or the element could never work; warnings are
 * tolerated but probably unintended.
 */
export function validateConfig(
  text: string,
  options: ValidateOptions = {},
): ValidationResult {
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

  if (options.device === 'apple')
    visit(doc, {
      // libyaml, on the Apple app, stops at an unquoted text of an inline
      // object or list when a colon touches a flow indicator, after a key
      // (`{a:}`, `{a :[1]}`) or inside a value (`{u: http://x/a:?b}`): the
      // whole config is refused.
      Scalar(_, node, parents) {
        if (node.type !== 'PLAIN' || !node.range) return;
        if (!parents.some((p) => isCollection(p) && p.flow)) return;
        const [start, end] = node.range;
        const written = text.slice(start, end);
        const inside = /:[,?[\]{}]/.test(written);
        if (!inside && !/^\s*:[,?[\]{}]/.test(text.slice(end))) return;
        issues.push({
          severity: 'warning',
          path: '',
          message: `Apple Watch cannot read this config: ${inside ? `put quotes around \`${written}\`` : `put a space after the colon of \`${written}\``}`,
          line: lc.linePos(start).line,
        });
      },
    });

  // Neither watch app reads them: kaml and the Apple parser both refuse the
  // whole config. One message is enough, on the first one.
  visit(doc, {
    Node(_, node) {
      const anchor = isAlias(node) ? node.source : node.anchor;
      if (!anchor) return;
      issues.push({
        severity: 'error',
        path: '',
        message: `the watch does not read YAML anchors and aliases: write the value of \`${anchor}\` again where it is used`,
        line: node.range ? lc.linePos(node.range[0]).line : undefined,
      });
      return visit.BREAK;
    },
  });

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
      if (r.roots.has('control'))
        for (const ref of text.matchAll(CONTROL_REF))
          ctx.controlUses.push({ name: ref[1], path });
    },
    device: options.device ?? 'wear',
    vars: {},
    secrets: [],
    connectorTypes: new Map(),
    sourceNames: new Set(),
    actionNames: new Set(),
    setActions: new Set(),
    screenIds: new Set(),
    screens: new Map(),
    actionUses: [],
    screenRefUses: [],
    screenIncludes: new Map(),
    widgetKeys: new Map(),
    valueKeys: new Set(),
    tileKeys: new Set(),
    openUses: [],
    explicitSourceUses: [],
    micConnectorUses: [],
    rootUses: [],
    controlUses: [],
    secretUses: [],
    needsHaConnector: null,
    needsAtvConnector: null,
    atvActions: new Set(),
  };

  checkTopLevel(ctx, cfg);
  checkConnectors(ctx, cfg);
  checkSources(ctx, cfg);
  checkActions(ctx, cfg);
  checkTls(ctx, cfg);
  checkScreens(ctx, cfg);
  checkTiles(ctx, cfg);
  checkComplications(ctx, cfg);
  if (ctx.device === 'apple') checkAppleRefresh(ctx, cfg);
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
    case 'scalarList':
      if (!Array.isArray(value))
        ctx.error(path, 'expected a list of texts or numbers');
      else
        value.forEach((v, i) => {
          if (!scalar(v))
            ctx.error([...path, i], 'expected a text or a number');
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

function walkComponent(ctx: Ctx, node: unknown, path: Path, tree: Tree) {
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
          walkComponent(ctx, child, [...path, 'children', i], tree),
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
  if (type === 'mic') {
    ctx.micConnectorUses.push({
      name: typeof c.connector === 'string' ? c.connector : undefined,
      path,
    });
    if (ctx.device === 'apple')
      ctx.warning(
        path,
        'the `mic` block may not work on Apple Watch - watchOS can block the direct connection it needs to the TV',
      );
  }
  if (type === 'screen') {
    if (typeof c.id === 'string' && c.id) {
      ctx.screenRefUses.push({
        name: c.id,
        owner: tree.owner,
        path: [...path, 'id'],
      });
      if (tree.owner) {
        const included = ctx.screenIncludes.get(tree.owner) ?? new Set();
        included.add(c.id);
        ctx.screenIncludes.set(tree.owner, included);
      }
    }
    if (
      c.fetch !== undefined &&
      c.fetch !== null &&
      !(typeof c.fetch === 'string' && FETCH_MODES.has(c.fetch))
    )
      ctx.warning(
        [...path, 'fetch'],
        'expected `async` (ignored by the watch: this screen will block the render like the others)',
      );
  }
  for (const [field, allowed] of Object.entries(ENUM_FIELDS[type] ?? {})) {
    const value = c[field];
    if (value === undefined || value === null) continue;
    if (!allowed.includes(String(value)))
      ctx.warning(
        [...path, field],
        `expected ${allowed.map((v) => `\`${v}\``).join(' or ')} (the watch falls back to \`${allowed[0]}\`)`,
      );
  }
  // Read like the watch does: `"9000"` is a number to it too
  const debounce = numberOr(c.debounce_ms, 0);
  if (debounce < 0 || debounce > MAX_DEBOUNCE_MS)
    ctx.warning(
      [...path, 'debounce_ms'],
      `expected a delay between 0 and ${MAX_DEBOUNCE_MS} ms: the watch sends at most 1.5 s after the first change anyway`,
    );
  if (type === 'curved_text' && !c.condition) tree.curved.push(path);
  // No round edge to follow on Apple Watch: the text is the title of the
  // screen, drawn by the system, and the header of a widget.
  if (type === 'curved_text' && ctx.device === 'apple') {
    const unused = ['color', 'size', 'hide_time'].filter((field) =>
      field === 'hide_time'
        ? isTrue(c[field])
        : c[field] !== undefined && c[field] !== null,
    );
    if (unused.length > 0)
      ctx.warning(
        [...path, unused[0]],
        `${quoted(unused)} ${unused.length > 1 ? 'have' : 'has'} no effect on Apple Watch - the curved text is the title of the screen there, and the header of a widget`,
      );
  }
  // A `set` action takes its value from the component: no `param` to name.
  const localAction =
    typeof c.action === 'string' && ctx.setActions.has(c.action);
  // Without `param` the value goes under `value`: only a missing action
  // makes a control display-only.
  if (type === 'slider' && !c.action)
    ctx.warning(path, 'slider without `action` is display-only');
  if (SCALED_TYPES.has(type)) checkScale(ctx, c, path);
  if (type === 'xy_pad' && c.format !== 'hex') {
    checkScale(ctx, c, path, 'x_');
    checkScale(ctx, c, path, 'y_');
  }
  if (type === 'slider' || type === 'range_slider') {
    const style = String(c.style ?? (type === 'slider' ? 'wear' : 'fin'));
    const wantsVertical = c.orientation === 'vertical';
    // Only a track that is dragged can stand up: the Wear slider and the
    // joined buttons are horizontal by construction.
    const vertical =
      wantsVertical &&
      (type === 'range_slider' || DRAG_SLIDER_STYLES.has(style));
    if (wantsVertical && !vertical)
      ctx.warning(
        [...path, 'orientation'],
        '`orientation: vertical` needs `style: pill` or `style: fin` (ignored by the watch)',
      );
    if (c.height !== undefined && c.height !== null) {
      const height = Number(c.height);
      const bounds = vertical ? SLIDER_VERTICAL : SLIDER_HEIGHT;
      // A thin track drawn flat keeps its line and its handle: `height`
      // only applies to what has a height to set
      const flatFin = !vertical && (type === 'range_slider' || style === 'fin');
      if (flatFin)
        ctx.warning(
          [...path, 'height'],
          type === 'range_slider'
            ? '`height` only applies to a vertical range_slider: the length of its track (ignored by the watch)'
            : '`height` does not apply to a horizontal `fin` slider (ignored by the watch)',
        );
      else if (
        !Number.isNaN(height) &&
        (height < bounds.min || height > bounds.max)
      )
        ctx.warning(
          [...path, 'height'],
          vertical
            ? `the watch draws a vertical slider between ${bounds.min} and ${bounds.max} dp long (default ${bounds.default})`
            : `the watch draws a slider between ${bounds.min} and ${bounds.max} dp high (default ${SLIDER_STYLE_HEIGHTS[style] ?? bounds.default})`,
        );
    }
    if (
      type === 'slider' &&
      c.tile_step !== undefined &&
      c.tile_step !== null
    ) {
      if (ctx.device === 'apple') appleTileStep(ctx, path);
      else if (!DRAG_SLIDER_STYLES.has(style))
        ctx.warning(
          [...path, 'tile_step'],
          '`tile_step` only applies to `style: pill` and `style: fin` (ignored by the watch)',
        );
      else
        checkTileStep(
          ctx,
          c,
          path,
          // A vertical track is capped on a tile, and a short track has
          // fewer segments: `tile_step` must fit in those
          vertical
            ? trackSegments(
                Math.min(
                  Math.min(
                    Math.max(
                      numberOr(c.height, SLIDER_VERTICAL.default),
                      SLIDER_VERTICAL.min,
                    ),
                    SLIDER_VERTICAL.max,
                  ),
                  TILE_VERTICAL_MAX,
                ),
              )
            : MAX_TRACK_SEGMENTS,
        );
    }
    if (type === 'slider' && style === 'steps') {
      const min = numberOr(c.min, 0);
      const max = numberOr(c.max, 100);
      const step = numberOr(c.step, 1);
      const levels =
        step > 0 && max > min ? Math.floor((max - min) / step + 1e-9) + 1 : 0;
      if (levels > MAX_STEP_BUTTONS)
        ctx.warning(
          [...path, 'step'],
          `\`style: steps\` draws at most ${MAX_STEP_BUTTONS} buttons, this range has ${levels} levels: use a larger \`step\``,
        );
      else if (
        Array.isArray(c.labels) &&
        c.labels.length > 0 &&
        c.labels.length !== levels
      )
        ctx.warning(
          [...path, 'labels'],
          `expected ${levels} labels, one per level (ignored by the watch, which shows the values)`,
        );
    }
    if (isTrue(c.buttons) && (vertical || !DRAG_SLIDER_STYLES.has(style)))
      ctx.warning(
        [...path, 'buttons'],
        '`buttons` only applies to a horizontal `pill` or `fin` slider',
      );
  }
  if (type === 'range_slider') {
    if (!c.action)
      ctx.warning(path, 'range_slider without `action` is display-only');
    else if (localAction)
      ctx.warning(
        [...path, 'action'],
        'a `set` action writes one variable: only the low value of the range would be kept',
      );
    for (const side of ['low', 'high'])
      if (!c[side])
        ctx.warning(
          path,
          `range_slider without \`${side}\` cannot show its range`,
        );
  }
  const arcDefaults = ARC_DEFAULTS[type];
  if (arcDefaults) {
    const edge = c.placement === 'edge';
    const sweep = numberOr(c.sweep, arcDefaults.sweep);
    if (sweep < ARC_SWEEP.min || sweep > ARC_SWEEP.max)
      ctx.warning(
        [...path, 'sweep'],
        `the watch draws an arc between ${ARC_SWEEP.min} and ${ARC_SWEEP.max} degrees`,
      );
    const thickness = numberOr(c.thickness, arcDefaults.thickness);
    // The Apple Watch screen is not round: an edge `swipe_confirm` is the
    // straight track of the list there, which has its own height.
    if (
      type === 'swipe_confirm' &&
      edge &&
      ctx.device === 'apple' &&
      c.thickness !== undefined &&
      c.thickness !== null
    )
      ctx.warning(
        [...path, 'thickness'],
        '`thickness` has no effect on Apple Watch - an edge `swipe_confirm` is drawn there as the straight track of the list, at the top of the screen',
      );
    else if (thickness < ARC_THICKNESS.min || thickness > ARC_THICKNESS.max)
      ctx.warning(
        [...path, 'thickness'],
        `the watch draws an arc between ${ARC_THICKNESS.min} and ${ARC_THICKNESS.max} dp thick`,
      );
    if (
      type === 'arc_slider' &&
      c.tile_step !== undefined &&
      c.tile_step !== null
    ) {
      if (ctx.device === 'apple') appleTileStep(ctx, path);
      else
        checkTileStep(
          ctx,
          c,
          path,
          c.style === 'dots' ? arcDots(sweep, edge) : arcSegments(sweep, edge),
        );
    }
    if (type === 'arc_slider' && isTrue(c.buttons) && sweep >= 360)
      ctx.warning(
        [...path, 'buttons'],
        '`buttons` puts an arrow past each end of the arc: a full ring has no ends, so none is drawn',
      );
    // A `swipe_confirm` in the list is a straight track: its arc fields only
    // describe the edge form.
    const dial = type !== 'swipe_confirm';
    if (c.size !== undefined && c.size !== null && dial) {
      const size = Number(c.size);
      // The Apple Watch screen is not round: an edge dial is drawn there
      // like the one in the list, at its `size`.
      if (edge && ctx.device !== 'apple')
        ctx.warning(
          [...path, 'size'],
          '`size` only applies to a dial in the list: an edge arc follows the screen',
        );
      else if (
        !Number.isNaN(size) &&
        (size < ARC_SIZE.min || size > ARC_SIZE.max)
      )
        ctx.warning(
          [...path, 'size'],
          `the watch draws a dial between ${ARC_SIZE.min} and ${ARC_SIZE.max} dp wide (default ${ARC_SIZE.default})`,
        );
    }
    if (edge)
      tree.edges.push({
        path,
        arc: {
          sweep: Math.min(Math.max(sweep, ARC_SWEEP.min), ARC_SWEEP.max),
          center: numberOr(c.center, arcDefaults.center),
        },
        conditional: Boolean(c.condition),
      });
  }
  if (type === 'arc_slider' && !c.action)
    ctx.warning(path, 'arc_slider without `action` is display-only');
  if (type === 'arc_range') {
    if (!c.action)
      ctx.warning(path, 'arc_range without `action` is display-only');
    else if (localAction)
      ctx.warning(
        [...path, 'action'],
        'a `set` action writes one variable: only the low value of the range would be kept',
      );
    for (const side of ['low', 'high'])
      if (!c[side])
        ctx.warning(
          path,
          `arc_range without \`${side}\` cannot show its range`,
        );
    if (isTrue(c.wrap) && numberOr(c.sweep, ARC_DEFAULTS.arc_range.sweep) < 360)
      ctx.warning(
        [...path, 'wrap'],
        '`wrap` needs a full ring, `sweep: 360` (ignored by the watch)',
      );
    if (c.format !== undefined && c.format !== null && c.format !== 'time')
      ctx.warning(
        [...path, 'format'],
        'expected `time` (ignored by the watch, which shows plain numbers)',
      );
  }
  if (type === 'ring_select') {
    const options = Array.isArray(c.options) ? c.options.map(String) : [];
    if (options.length === 0)
      ctx.warning(path, 'ring_select without `options` has nothing to choose');
    else if (options.length > MAX_RING_OPTIONS)
      ctx.warning(
        [...path, 'options'],
        `the watch shows at most ${MAX_RING_OPTIONS} options, the others are left out`,
      );
    if (new Set(options).size !== options.length)
      ctx.warning(
        [...path, 'options'],
        'the same option appears twice: the watch could not tell which one is selected',
      );
    if (
      Array.isArray(c.labels) &&
      c.labels.length > 0 &&
      c.labels.length !== options.length
    )
      ctx.warning(
        [...path, 'labels'],
        `expected ${options.length} labels, one per option (ignored by the watch, which shows the options)`,
      );
    if (!c.action)
      ctx.warning(path, 'ring_select without `action` is display-only');
    if (!c.value)
      ctx.warning(
        path,
        "ring_select without `value` can't show the current option",
      );
  }
  if (type === 'xy_pad' && c.format === 'hex') {
    // One `#rrggbb` colour in and out: `value` and `param` instead of the axes
    if (!c.action) ctx.warning(path, 'xy_pad without `action` is display-only');
    if (!c.value)
      ctx.warning(
        path,
        'xy_pad with `format: hex` needs `value` to show its colour',
      );
    if (c.shape !== 'wheel')
      ctx.warning(
        [...path, 'format'],
        '`format: hex` reads a colour wheel: add `shape: wheel` (the watch draws a square otherwise)',
      );
    for (const axis of ['x', 'y', 'x_param', 'y_param'])
      if (c[axis] !== undefined && c[axis] !== null)
        ctx.warning(
          [...path, axis],
          `\`${axis}\` is not used with \`format: hex\`: the colour comes from \`value\` and goes under \`param\``,
        );
  } else if (type === 'xy_pad') {
    if (!c.action) ctx.warning(path, 'xy_pad without `action` is display-only');
    else if (localAction)
      ctx.warning(
        [...path, 'action'],
        'a `set` action writes one variable: only one of the two values would be kept',
      );
    for (const axis of ['x', 'y'])
      if (!c[axis])
        ctx.warning(
          path,
          `xy_pad without \`${axis}\` cannot show its position`,
        );
    if (String(c.x_param ?? 'x') === String(c.y_param ?? 'y'))
      ctx.error(
        [...path, 'y_param'],
        '`x_param` and `y_param` are the same name: one value would overwrite the other',
      );
  }
  if (type === 'xy_pad') {
    if (c.size !== undefined && c.size !== null) {
      const size = Number(c.size);
      if (!Number.isNaN(size) && (size < XY_SIZE.min || size > XY_SIZE.max))
        ctx.warning(
          [...path, 'size'],
          `the watch draws a pad between ${XY_SIZE.min} and ${XY_SIZE.max} dp wide (default ${XY_SIZE.default})`,
        );
    }
    if (Array.isArray(c.colors) && c.colors.length > 0) {
      if (c.shape === 'wheel')
        ctx.warning(
          [...path, 'colors'],
          '`colors` only applies to `shape: square`: a wheel paints the hues',
        );
      else if (c.colors.length !== 2)
        ctx.warning(
          [...path, 'colors'],
          'expected two colors: the left side, then the right side',
        );
    }
  }
  if (type === 'swipe_confirm') {
    if (!c.action)
      ctx.warning(path, 'swipe_confirm without `action` does nothing');
    if (c.threshold !== undefined && c.threshold !== null) {
      const threshold = Number(c.threshold);
      if (
        !Number.isNaN(threshold) &&
        (threshold < SWIPE_THRESHOLD.min || threshold > SWIPE_THRESHOLD.max)
      )
        ctx.warning(
          [...path, 'threshold'],
          `expected a share of the track between ${SWIPE_THRESHOLD.min} and ${SWIPE_THRESHOLD.max} (default ${SWIPE_THRESHOLD.default})`,
        );
    }
  }
  if (c.key !== undefined && c.key !== null) {
    const key = String(c.key);
    if (!WIDGET_KEY.test(key)) {
      ctx.error(
        [...path, 'key'],
        '`key` is made of letters, digits, `_`, `-` and `.` (it is the name in `weardash://widget/<key>`)',
      );
    } else if (ctx.widgetKeys.has(key)) {
      ctx.error(
        [...path, 'key'],
        `\`key: ${key}\` is already used by another component: a link could not tell them apart`,
      );
    } else {
      ctx.widgetKeys.set(key, path);
      if (VALUE_CONTROLS.has(type)) ctx.valueKeys.add(key);
      if (tree.tile) {
        ctx.tileKeys.add(key);
        // These controls cannot be set from a tile: a tap opens them alone,
        // which the watch only does for a control declared in a screen.
        if (TAP_OPENS_TYPES.has(type))
          ctx.warning(
            [...path, 'key'],
            `\`key: ${key}\` is declared in a tile: a tap on this ${type} cannot open it alone, the watch only opens controls declared in a screen (the tile can be made of that screen instead)`,
          );
      }
    }
  }
  if (type === 'button' && c.open !== undefined && c.open !== null) {
    const link = OPEN_LINK.exec(String(c.open).trim());
    if (!link) {
      ctx.error(
        [...path, 'open'],
        'expected `weardash://screen/<id>` or `weardash://widget/<key>?mode=quick`',
      );
    } else {
      ctx.openUses.push({
        kind: link[1].toLowerCase() as 'screen' | 'widget',
        name: link[2],
        path: [...path, 'open'],
      });
    }
    // A link the watch cannot read leaves the button its action.
    if (link && c.action)
      ctx.warning(
        [...path, 'action'],
        'a button with `open` opens its target and never runs `action`',
      );
  }
  if (type === 'button' && !c.action && !c.open)
    ctx.warning(path, 'button without `action` does nothing');
  if (type === 'toggle') {
    if (!c.action) ctx.warning(path, 'toggle without `action` does nothing');
    if (!c.value)
      ctx.warning(path, "toggle without `value` can't show its state");
  }
  if (type === 'stepper' && !c.action)
    ctx.warning(path, 'stepper without `action` is display-only');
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
        'very long capture - the watch buffers it all in memory',
      );
    }
  }
}

/** Walks one whole tree (a screen or tile root), then checks it as a whole. */
function walkTree(
  ctx: Ctx,
  root: unknown,
  path: Path,
  owner?: string,
  tile = false,
) {
  const tree: Tree = { owner, tile, curved: [], edges: [] };
  walkComponent(ctx, root, path, tree);
  if (tree.curved.length > 1)
    ctx.warning(
      tree.curved[1],
      'several `curved_text` without `condition`: only the first one is drawn',
    );

  // Edge arcs share one ring, the screen edge. The watch keeps the first
  // ones written and drops whatever overlaps them. Arcs under a `condition`
  // may never be shown together, so only the unconditional ones are compared.
  const always = tree.edges.filter((edge) => !edge.conditional);
  const kept: typeof always = [];
  for (const edge of always) {
    if (kept.some((other) => arcsOverlap(other.arc, edge.arc)))
      ctx.warning(
        edge.path,
        'this edge arc overlaps another one written before it: the watch only draws the first',
      );
    else if (kept.length >= MAX_EDGE_CONTROLS)
      ctx.warning(
        edge.path,
        `the watch draws at most ${MAX_EDGE_CONTROLS} edge arcs on a screen`,
      );
    else kept.push(edge);
  }
  // An arc that covers the top of the screen takes the place of the time
  // and of the curved text. Losing the time is the point of a full-screen
  // dial; losing a text that was written on purpose deserves a word. Not on
  // Apple Watch: an edge control lies flat at the top of the screen there,
  // and nothing covers the title the curved text has become.
  if (tree.curved.length && ctx.device !== 'apple')
    for (const edge of tree.edges)
      if (arcCovers(edge.arc, 0, TOP_TEXT_REACH))
        ctx.warning(
          edge.path,
          'this edge arc covers the top of the screen: the `curved_text` is not drawn while it shows',
        );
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

  // Defaults of the local state. Plain values: they are not templated.
  if (cfg.state !== undefined && cfg.state !== null) {
    if (!isPlainObject(cfg.state)) {
      ctx.error(['state'], 'expected a map of default values');
    } else {
      for (const [name, value] of Object.entries(cfg.state)) {
        if (!STATE_VAR.test(name))
          ctx.error(
            ['state', name],
            'state variable names use letters, digits and `_`',
          );
        if (!scalar(value))
          ctx.error(['state', name], 'expected a text, number or boolean');
      }
    }
  }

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
        `this config declares format version ${cfg.version} - this editor knows version ${FORMAT_VERSION}; newer fields may be ignored`,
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
        // check - everything after them is the same dialect.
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
      // Said once, on the first one
      if (ctx.device === 'apple' && ctx.atvActions.size === 0)
        ctx.warning(
          path,
          '`atv` actions may not work on Apple Watch - watchOS can block a direct connection to the TV, and a widget never runs them: sending the key through Home Assistant works everywhere',
        );
      ctx.atvActions.add(name);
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
    if (kind === 'set') {
      ctx.setActions.add(name);
      if (typeof def.var === 'string' && !STATE_VAR.test(def.var))
        ctx.error(
          [...path, 'var'],
          '`var` must be a name made of letters, digits and `_` (read back as `state.<var>`)',
        );
    }
    for (const field of ['then_refresh', 'then_apply'] as const) {
      const names = def[field];
      if (!Array.isArray(names)) continue;
      names.forEach((s, i) => {
        if (typeof s === 'string' && !ctx.sourceNames.has(s))
          ctx.error([...path, field, i], `unknown source \`${s}\``);
      });
    }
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
        'hostnames are matched in lowercase - write it lowercase',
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
        'empty tls entry - declare `ca:` (PEM) and/or `client_p12:` (secret name)',
      );
    }
    if (typeof def.ca === 'string' && !def.ca.includes('BEGIN CERTIFICATE')) {
      ctx.error(
        [...path, 'ca'],
        'expected PEM content (-----BEGIN CERTIFICATE-----)',
      );
    } else if (def.ca && ctx.device === 'apple') {
      ctx.warning(
        [...path, 'ca'],
        'under a `ca`, Apple Watch refuses a server certificate valid for more than 825 days - issue a shorter one, or remove `ca` and accept the fingerprint on the watch',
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
  /** Launcher slot → id of the first screen that asked for it. */
  const slots = new Map<number, string>();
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
      else ctx.screens.set(s.id, s);
      ctx.screenIds.add(s.id);
    }
    if (s.launcher_slot !== undefined && s.launcher_slot !== null) {
      const slot = Number(s.launcher_slot);
      // Not a number at all: `checkObject` has already said so
      if (Number.isNaN(slot)) {
        /* already reported */
      } else if (!Number.isInteger(slot) || slot < 1 || slot > LAUNCHER_SLOTS)
        ctx.warning(
          [...path, 'launcher_slot'],
          `expected a slot from 1 to ${LAUNCHER_SLOTS}: the watch app has ${LAUNCHER_SLOTS} launcher shortcuts (ignored by the watch)`,
        );
      else if (slots.has(slot))
        ctx.warning(
          [...path, 'launcher_slot'],
          `launcher slot ${slot} is already taken by screen \`${slots.get(slot)}\`: only that one gets the shortcut`,
        );
      else slots.set(slot, String(s.id ?? ''));
    }
    if (s.root !== undefined && s.root !== null)
      walkTree(
        ctx,
        s.root,
        [...path, 'root'],
        typeof s.id === 'string' && s.id ? s.id : undefined,
      );
  });
  if (screens.length === 0)
    ctx.warning(
      ['screens'],
      'no screens - the watch will have nothing to show',
    );

  // What the app opens on: the home list, the last screen, or a given one.
  if (cfg.start_screen !== undefined && cfg.start_screen !== null) {
    const start = String(cfg.start_screen).trim();
    if (!scalar(cfg.start_screen)) {
      ctx.error(['start_screen'], 'expected `home`, `last` or a screen id');
    } else if (START_SCREENS.includes(start)) {
      if (ctx.screenIds.has(start))
        ctx.warning(
          ['start_screen'],
          `\`${start}\` is a keyword here, not the screen of that id: rename the screen to open the app on it`,
        );
    } else if (!ctx.screenIds.has(start)) {
      ctx.warning(
        ['start_screen'],
        `unknown screen \`${start}\`: the app will open on its home list (expected \`home\`, \`last\` or a screen id)`,
      );
    }
  }
}

/**
 * How many `xy_pad` a tile would show: the blocks of its tree, includes
 * followed, except those a `!is_tile` condition keeps off tiles.
 */
function padsOnTile(ctx: Ctx, root: unknown, trail: string[] = []): number {
  if (!isPlainObject(root)) return 0;
  if (APP_ONLY_CONDITION.test(String(root.condition ?? ''))) return 0;
  if (root.type === 'xy_pad') return 1;
  if (root.type === 'screen' && typeof root.id === 'string') {
    if (trail.includes(root.id) || trail.length >= MAX_SCREEN_DEPTH) return 0;
    return padsOnTile(ctx, ctx.screens.get(root.id)?.root, [...trail, root.id]);
  }
  const children = Array.isArray(root.children) ? root.children : [];
  return children.reduce(
    (n: number, child) => n + padsOnTile(ctx, child, trail),
    0,
  );
}

/**
 * The blocks of a tile's tree in the order met, includes followed. Those a
 * `!is_tile` condition keeps off tiles are left out unless `offTile` asks
 * for them: the watch still reads their sources.
 */
function blocksOnTile(
  ctx: Ctx,
  root: unknown,
  offTile = false,
  found: Record<string, unknown>[] = [],
  trail: string[] = [],
): Record<string, unknown>[] {
  if (!isPlainObject(root)) return found;
  if (!offTile && APP_ONLY_CONDITION.test(String(root.condition ?? '')))
    return found;
  found.push(root);
  if (root.type === 'screen' && typeof root.id === 'string') {
    if (trail.includes(root.id) || trail.length >= MAX_SCREEN_DEPTH)
      return found;
    return blocksOnTile(ctx, ctx.screens.get(root.id)?.root, offTile, found, [
      ...trail,
      root.id,
    ]);
  }
  const children = Array.isArray(root.children) ? root.children : [];
  children.forEach((child) => blocksOnTile(ctx, child, offTile, found, trail));
  return found;
}

/**
 * On Apple Watch a tile is a Smart Stack widget. These controls are read
 * there, not set: a tap opens them in the app.
 */
const APPLE_WIDGET_READ_ONLY = new Set([
  'slider',
  'stepper',
  'range_slider',
  'arc_slider',
  'arc_range',
  'ring_select',
  'xy_pad',
]);

/**
 * What these controls need to be shown by a widget: they have no value it
 * could write, so without any of these fields nothing is left of them.
 */
const APPLE_WIDGET_NEEDS: Record<string, string[]> = {
  xy_pad: ['label'],
};

/** Blocks a widget shows as a toggle: a tap runs their action there. */
const APPLE_WIDGET_TOGGLES = new Set(['toggle', 'swipe_confirm']);

/** Blocks an Apple Watch widget does not show at all. */
const APPLE_WIDGET_HIDDEN = new Set([
  'image',
  'graph',
  'input',
  'voice',
  'mic',
]);

const quoted = (types: string[]) => types.map((t) => `\`${t}\``).join(', ');

/**
 * What an Apple Watch widget keeps of a tile: the controls it shows without
 * setting them, with where a tap on them leads, and the blocks it leaves
 * out. A control opens alone when a screen declares its `key`, which is
 * where the app looks for it; otherwise the tap opens the screen of the
 * tile, and nothing when the tile has none.
 */
function checkAppleWidget(
  ctx: Ctx,
  path: Path,
  blocks: Record<string, unknown>[],
  screen: string | null,
) {
  const note = (list: string[], item: string) => {
    if (!list.includes(item)) list.push(item);
  };
  const blank = (value: unknown) => String(value ?? '').trim() === '';
  const alone: string[] = [];
  const elsewhere: string[] = [];
  const hidden: string[] = [];
  const fails: string[] = [];
  for (const block of blocks) {
    const type = String(block.type ?? '');
    if (APPLE_WIDGET_HIDDEN.has(type)) note(hidden, `\`${type}\``);
    // A button or a toggle that takes a tap with nothing to read: the app
    // still draws it, the widget does not. A `swipe_confirm` is a toggle
    // there, as on a Wear OS tile.
    const touched =
      (type === 'button' && !(blank(block.action) && blank(block.open))) ||
      (APPLE_WIDGET_TOGGLES.has(type) && !blank(block.action));
    if (touched && blank(block.label) && blank(block.icon))
      note(hidden, `\`${type}\` without \`label\` or \`icon\``);
    // A well-formed `open:` wins over the action of a button.
    else if (
      touched &&
      ctx.atvActions.has(String(block.action)) &&
      !(type === 'button' && OPEN_LINK.test(String(block.open ?? '')))
    )
      note(fails, `\`${String(block.action)}\``);
    if (!APPLE_WIDGET_READ_ONLY.has(type)) continue;
    const needs = APPLE_WIDGET_NEEDS[type] ?? [];
    if (needs.length > 0 && needs.every((field) => blank(block[field]))) {
      note(
        hidden,
        `\`${type}\` without ${quoted(needs).replace(', ', ' or ')}`,
      );
      continue;
    }
    const key = blank(block.key) ? null : String(block.key);
    const opensAlone =
      key !== null && ctx.widgetKeys.has(key) && !ctx.tileKeys.has(key);
    note(opensAlone ? alone : elsewhere, `\`${type}\``);
  }
  const readOnly = (types: string[]) =>
    `on Apple Watch a tile is a Smart Stack widget: ${types.join(', ')} cannot be set there - the widget shows them read-only and a tap`;
  if (alone.length > 0)
    ctx.warning(path, `${readOnly(alone)} opens the control alone in the app`);
  if (elsewhere.length > 0)
    ctx.warning(
      path,
      screen !== null
        ? `${readOnly(elsewhere)} opens the screen \`${screen}\`. With a \`key\` declared in a screen, the control opens alone`
        : `${readOnly(elsewhere)} only opens the app, not the control: the tile has no \`screen\` to open, and only a control with a \`key\` declared in a screen opens alone`,
    );
  if (fails.length > 0)
    ctx.warning(
      path,
      `an Apple Watch widget cannot send keys to the TV: a tap that runs ${fails.join(', ')} only shows an error there - it works from the screen in the app`,
    );
  if (hidden.length > 0)
    ctx.warning(
      path,
      `an Apple Watch widget does not show ${hidden.join(', ')}`,
    );
}

/** What a Smart Stack widget keeps of a tile, under its header. */
const APPLE_WIDGET_ROWS = 2;
const APPLE_WIDGET_ITEMS = 4;

/** Blocks a widget walks through: their children take the rows. */
const APPLE_WIDGET_THROUGH = new Set(['column', 'row', 'box', 'screen']);

/**
 * The types of the blocks a widget has no room left for: it keeps two rows,
 * four items on a row, in the order written (`WidgetTile` on the watch,
 * `flattenTile` in the editor). Only the blocks sure to be shown are
 * counted, those without a `condition`: the answer is a floor, never a false
 * alarm. A block with nothing to read takes no room, as on the watch.
 */
function beyondAppleWidget(
  ctx: Ctx,
  root: unknown,
  owner: string | null,
): string[] {
  const blank = (value: unknown) => String(value ?? '').trim() === '';
  const beyond: string[] = [];
  let rows = 0;
  const leave = (type: string) => {
    if (!beyond.includes(type)) beyond.push(type);
  };
  /** A block the widget shows for sure, as far as the config tells. */
  const sure = (node: unknown): node is Record<string, unknown> =>
    isPlainObject(node) &&
    (blank(node.condition) || String(node.condition).trim() === 'is_tile');
  /** Does this simple block give an item to read? */
  const readable = (c: Record<string, unknown>): boolean => {
    const type = String(c.type ?? '');
    if (APPLE_WIDGET_HIDDEN.has(type)) return false;
    if (type === 'text') return !(blank(c.value) && blank(c.icon));
    if (type === 'button' || APPLE_WIDGET_TOGGLES.has(type))
      return !(blank(c.label) && blank(c.icon));
    const needs = APPLE_WIDGET_NEEDS[type];
    if (needs) return !needs.every((field) => blank(c[field]));
    return APPLE_WIDGET_READ_ONLY.has(type);
  };
  const push = (types: string[]) => {
    if (rows < APPLE_WIDGET_ROWS) rows += 1;
    else types.forEach(leave);
  };
  const childrenOf = (c: Record<string, unknown>) =>
    (Array.isArray(c.children) ? c.children : []).filter(sure);
  // `trail`: the screens being walked, to stop a screen that includes
  // itself; `depth`: how many includes were followed.
  const walk = (node: unknown, trail: string[], depth: number) => {
    if (!sure(node)) return;
    const type = String(node.type ?? '');
    if (type === 'column' || type === 'box') {
      childrenOf(node).forEach((child) => walk(child, trail, depth));
    } else if (type === 'row') {
      const children = childrenOf(node);
      // A row holding a container, an include or an `arc` is walked through;
      // a row of simple blocks is one line of items.
      const nested = children.some(
        (child) =>
          APPLE_WIDGET_THROUGH.has(String(child.type ?? '')) ||
          child.type === 'arc',
      );
      if (nested) {
        children.forEach((child) => walk(child, trail, depth));
        return;
      }
      const items = children.filter(readable).map((c) => String(c.type));
      if (items.length === 0) return;
      const fits = rows < APPLE_WIDGET_ROWS;
      push(items);
      if (fits) items.slice(APPLE_WIDGET_ITEMS).forEach(leave);
    } else if (type === 'arc') {
      push([type]);
    } else if (type === 'screen') {
      const id = blank(node.id) ? null : String(node.id);
      const target = id === null ? undefined : ctx.screens.get(id);
      if (id === null || !target) return;
      if (trail.includes(id) || depth >= MAX_SCREEN_DEPTH) return;
      walk(target.root, [...trail, id], depth + 1);
    } else if (readable(node)) {
      push([type]);
    }
  };
  walk(root, owner === null ? [] : [owner], 0);
  return beyond;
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
      walkTree(ctx, t.root, [...path, 'root'], undefined, true);
    // Un pavé XY ne se règle pas d'un tap : sur une tuile il n'est qu'une
    // image, et un tap l'ouvre dans l'app. Mieux vaut l'en garder.
    const root =
      t.root ??
      (typeof t.screen === 'string'
        ? ctx.screens.get(t.screen)?.root
        : undefined);
    if (
      ctx.device !== 'apple' &&
      root !== undefined &&
      root !== null &&
      padsOnTile(ctx, root) > 0
    )
      ctx.warning(
        path,
        'an xy_pad cannot be set from a tile: it is shown read-only and a tap opens it in quick mode. Hide it there with `condition: "!is_tile"` and keep the tile for taps',
      );
    if (ctx.device === 'apple' && root !== undefined && root !== null) {
      const screen = typeof t.screen === 'string' && t.screen ? t.screen : null;
      checkAppleWidget(ctx, path, blocksOnTile(ctx, root), screen);
      // A tile that takes the tree of its screen walks it from inside: that
      // screen cannot be included again.
      const owner = t.root === undefined || t.root === null ? screen : null;
      const beyond = beyondAppleWidget(ctx, root, owner);
      if (beyond.length > 0)
        ctx.warning(
          path,
          `an Apple Watch widget keeps a header and ${APPLE_WIDGET_ROWS} rows of ${APPLE_WIDGET_ITEMS} items at most, in the order written: ${quoted(beyond)} ${beyond.length > 1 ? 'come after them and are' : 'comes after them and is'} left out there`,
        );
    }
  });
  if (tiles.length > 3 && ctx.device === 'apple')
    ctx.warning(
      ['tiles'],
      'Apple Watch has 3 tile widgets - a tile beyond the third shows there only once picked in the app settings',
    );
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
    if (comp.type === 'ranged_value') checkScale(ctx, comp, path);
    if (comp.type === 'monochromatic_image' && ctx.device === 'apple') {
      ctx.warning(
        [...path, 'type'],
        'Apple Watch has no icon-only complications - rendered there as short text',
      );
    }
    if (
      typeof comp.screen === 'string' &&
      comp.screen &&
      !ctx.screenIds.has(comp.screen)
    ) {
      ctx.error([...path, 'screen'], `unknown screen \`${comp.screen}\``);
    }
    // Tap opens one control alone (quick mode). Resolved by the reference
    // pass, once every component key is known.
    if (typeof comp.widget === 'string' && comp.widget)
      ctx.openUses.push({
        kind: 'widget',
        name: comp.widget,
        path: [...path, 'widget'],
      });
  });
  if (complications.length > 3 && ctx.device === 'apple')
    ctx.warning(
      ['complications'],
      'Apple Watch has 3 complication slots - a complication beyond the third shows there only once picked in the app settings',
    );
}

// ---------- Apple Watch: how often a widget reads ----------

/** watchOS redraws a widget or a complication every 15 minutes at most. */
const APPLE_WIDGET_REFRESH_S = 900;

/** The sources the templates of `value` name, whatever its shape. */
function sourcesNamed(value: unknown, found: Set<string>) {
  if (typeof value === 'string') {
    const refs = newRefs();
    templateRefs(value, refs);
    refs.roots.forEach((name) => found.add(name));
  } else if (Array.isArray(value)) {
    value.forEach((item) => sourcesNamed(item, found));
  } else if (isPlainObject(value)) {
    Object.values(value).forEach((item) => sourcesNamed(item, found));
  }
}

/**
 * The fields of a block whose templates name the sources the watch reads
 * for it (`collectSourceNeeds` in both apps). A field left out, like
 * `icon_color`, or `source` on anything but a graph, makes it read nothing.
 */
const SOURCE_FIELDS: Record<string, string[]> = {
  text: ['value', 'color', 'icon'],
  button: ['label', 'color', 'icon'],
  arc: ['value', 'max', 'color'],
  slider: ['value', 'label', 'color'],
  range_slider: ['low', 'high', 'label', 'color'],
  arc_slider: ['value', 'label', 'caption', 'color'],
  arc_range: ['low', 'high', 'label', 'caption', 'color'],
  ring_select: ['value', 'label', 'color'],
  xy_pad: ['x', 'y', 'value', 'label', 'colors'],
  swipe_confirm: ['value', 'label', 'color', 'icon'],
  image: ['url', 'headers'],
  toggle: ['value', 'label', 'icon'],
  stepper: ['value', 'label'],
  input: ['label', 'icon'],
  voice: ['label', 'icon'],
  curved_text: ['value', 'color'],
};

/**
 * A source read by a tile or a complication, whose `refresh` asks for more
 * than a widget gets on Apple Watch: said once per source, and only for a
 * pace the config wrote. The watch reads every source of a tile's tree,
 * hidden blocks and included screens too.
 */
function checkAppleRefresh(ctx: Ctx, cfg: Record<string, unknown>) {
  const sources = isPlainObject(cfg.sources) ? cfg.sources : {};
  const read = new Set<string>();
  for (const tile of Array.isArray(cfg.tiles) ? cfg.tiles : []) {
    if (!isPlainObject(tile)) continue;
    const root =
      tile.root ??
      (typeof tile.screen === 'string'
        ? ctx.screens.get(tile.screen)?.root
        : undefined);
    for (const block of blocksOnTile(ctx, root, true)) {
      if (typeof block.condition === 'string') {
        const refs = newRefs();
        conditionRefs(block.condition, refs);
        refs.roots.forEach((name) => read.add(name));
      }
      const type = String(block.type ?? '');
      // A graph names its source directly.
      if (type === 'graph' && typeof block.source === 'string')
        read.add(block.source);
      for (const field of SOURCE_FIELDS[type] ?? [])
        sourcesNamed(block[field], read);
    }
  }
  for (const comp of Array.isArray(cfg.complications)
    ? cfg.complications
    : []) {
    if (!isPlainObject(comp)) continue;
    for (const field of ['value', 'title', 'icon'])
      sourcesNamed(comp[field], read);
  }
  for (const [name, def] of Object.entries(sources)) {
    if (!read.has(name) || !isPlainObject(def)) continue;
    if (def.refresh === undefined || def.refresh === null) continue;
    const refresh = Number(def.refresh);
    if (Number.isNaN(refresh) || refresh >= APPLE_WIDGET_REFRESH_S) continue;
    ctx.warning(
      ['sources', name, 'refresh'],
      `on Apple Watch a widget or a complication is read again every 15 minutes at most: \`refresh: ${def.refresh}\` only holds in the app there`,
    );
  }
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
      ctx.warning(use.path, 'mic needs an `atv` connector - none is declared');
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
  if (ctx.sourceNames.has('state')) {
    ctx.error(
      ['sources', 'state'],
      '`state` is reserved: it carries the local variables written by `type: set` actions (`state.<var>`)',
    );
  }
  if (ctx.sourceNames.has('control')) {
    ctx.error(
      ['sources', 'control'],
      '`control` is reserved: it carries the current value of the controls named by `key:` (`control.<key>`)',
    );
  }
  // `control.<key>` reads a control: the key must be one that holds a value.
  const seenControlWarn = new Set<string>();
  for (const use of ctx.controlUses) {
    if (ctx.valueKeys.has(use.name) || seenControlWarn.has(use.name)) continue;
    seenControlWarn.add(use.name);
    ctx.warning(
      use.path,
      ctx.widgetKeys.has(use.name)
        ? `\`control.${use.name}\` reads a block that holds no value: only sliders, steppers, arcs, selectors and pads have one`
        : `\`control.${use.name}\` reads no control: give \`key: ${use.name}\` to the slider or the arc whose value this shows`,
    );
  }

  // Screen includes: the target must exist, and a screen must not end up
  // including itself (the watch stops at the loop and draws a placeholder).
  const reaches = (
    from: string,
    target: string,
    seen: Set<string>,
  ): boolean => {
    for (const next of ctx.screenIncludes.get(from) ?? []) {
      if (next === target) return true;
      if (seen.has(next)) continue;
      seen.add(next);
      if (reaches(next, target, seen)) return true;
    }
    return false;
  };
  for (const use of ctx.screenRefUses) {
    if (!ctx.screenIds.has(use.name)) {
      ctx.error(use.path, `unknown screen \`${use.name}\``);
    } else if (
      use.owner &&
      (use.name === use.owner || reaches(use.name, use.owner, new Set()))
    ) {
      ctx.error(
        use.path,
        `screen \`${use.owner}\` ends up including itself through \`${use.name}\``,
      );
    }
  }
  for (const use of ctx.openUses) {
    if (use.kind === 'screen' && !ctx.screenIds.has(use.name))
      ctx.error(use.path, `unknown screen \`${use.name}\``);
    if (use.kind === 'widget' && !ctx.widgetKeys.has(use.name))
      ctx.error(
        use.path,
        `no component has \`key: ${use.name}\`: give that key to the control this should open`,
      );
    else if (use.kind === 'widget' && ctx.tileKeys.has(use.name))
      ctx.warning(
        use.path,
        `\`key: ${use.name}\` is declared in a tile: the watch only opens controls declared in a screen (the tile can be made of that screen instead)`,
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
