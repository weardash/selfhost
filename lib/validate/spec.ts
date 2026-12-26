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
  | 'scalarList' // list of texts or numbers, read as texts (labels, options)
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
    open: { kind: 'string' },
    key: { kind: 'string' },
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
    height: { kind: 'number' },
    // Gap between two tappable segments on a tile (pill and fin styles)
    tile_step: { kind: 'number' },
    debounce_ms: { kind: 'number' },
    haptic: { kind: 'string' },
    style: { kind: 'string' },
    orientation: { kind: 'string' },
    label: { kind: 'string' },
    unit: { kind: 'string' },
    color: { kind: 'string' },
    buttons: { kind: 'string' },
    labels: { kind: 'scalarList' },
    key: { kind: 'string' },
  },
  range_slider: {
    low: { kind: 'string' },
    high: { kind: 'string' },
    min: { kind: 'number' },
    max: { kind: 'number' },
    step: { kind: 'number' },
    min_gap: { kind: 'number' },
    action: { kind: 'string' },
    param_low: { kind: 'string' },
    param_high: { kind: 'string' },
    label: { kind: 'string' },
    unit: { kind: 'string' },
    color: { kind: 'string' },
    style: { kind: 'string' },
    orientation: { kind: 'string' },
    height: { kind: 'number' },
    debounce_ms: { kind: 'number' },
    haptic: { kind: 'string' },
    key: { kind: 'string' },
  },
  // Slider along an arc: a dial in the list, or an arc on the screen edge.
  arc_slider: {
    value: { kind: 'string' },
    min: { kind: 'number' },
    max: { kind: 'number' },
    step: { kind: 'number' },
    action: { kind: 'string' },
    param: { kind: 'string' },
    label: { kind: 'string' },
    unit: { kind: 'string' },
    caption: { kind: 'string' },
    color: { kind: 'string' },
    sweep: { kind: 'number' },
    center: { kind: 'number' },
    thickness: { kind: 'number' },
    ticks: { kind: 'string' },
    // `dots`: separate dots along the arc, the one at the value lit
    style: { kind: 'string' },
    // An arrow past each end of the arc, one step back or forward
    buttons: { kind: 'string' },
    // Gap between two tappable segments on a tile
    tile_step: { kind: 'number' },
    size: { kind: 'number' },
    placement: { kind: 'string' },
    debounce_ms: { kind: 'number' },
    haptic: { kind: 'string' },
    key: { kind: 'string' },
  },
  // Two handles on an arc: a range, possibly through the junction of a ring.
  arc_range: {
    low: { kind: 'string' },
    high: { kind: 'string' },
    min: { kind: 'number' },
    max: { kind: 'number' },
    step: { kind: 'number' },
    min_gap: { kind: 'number' },
    action: { kind: 'string' },
    param_low: { kind: 'string' },
    param_high: { kind: 'string' },
    label: { kind: 'string' },
    unit: { kind: 'string' },
    caption: { kind: 'string' },
    color: { kind: 'string' },
    sweep: { kind: 'number' },
    center: { kind: 'number' },
    thickness: { kind: 'number' },
    size: { kind: 'number' },
    placement: { kind: 'string' },
    wrap: { kind: 'string' },
    drag_range: { kind: 'string' },
    format: { kind: 'string' },
    debounce_ms: { kind: 'number' },
    haptic: { kind: 'string' },
    key: { kind: 'string' },
  },
  // Named options set on an arc. The action receives the option's text.
  ring_select: {
    options: { kind: 'scalarList' },
    labels: { kind: 'scalarList' },
    value: { kind: 'string' },
    action: { kind: 'string' },
    param: { kind: 'string' },
    label: { kind: 'string' },
    color: { kind: 'string' },
    sweep: { kind: 'number' },
    center: { kind: 'number' },
    thickness: { kind: 'number' },
    size: { kind: 'number' },
    placement: { kind: 'string' },
    debounce_ms: { kind: 'number' },
    haptic: { kind: 'string' },
    key: { kind: 'string' },
  },
  // Two values set with one finger, sent in the same action call.
  xy_pad: {
    shape: { kind: 'string' },
    // `hex`: one `#rrggbb` colour read from `value`, sent under `param`
    format: { kind: 'string' },
    value: { kind: 'string' },
    param: { kind: 'string' },
    label: { kind: 'string' },
    x: { kind: 'string' },
    x_min: { kind: 'number' },
    x_max: { kind: 'number' },
    x_step: { kind: 'number' },
    x_param: { kind: 'string' },
    x_unit: { kind: 'string' },
    y: { kind: 'string' },
    y_min: { kind: 'number' },
    y_max: { kind: 'number' },
    y_step: { kind: 'number' },
    y_param: { kind: 'string' },
    y_unit: { kind: 'string' },
    colors: { kind: 'scalarList' },
    action: { kind: 'string' },
    size: { kind: 'number' },
    debounce_ms: { kind: 'number' },
    key: { kind: 'string' },
  },
  // The action only runs once the thumb has been slid to the end.
  swipe_confirm: {
    label: { kind: 'string' },
    icon: { kind: 'string' },
    action: { kind: 'string' },
    // State read by the switch this block becomes on a tile, as on a toggle
    value: { kind: 'string' },
    on: { kind: 'string' },
    threshold: { kind: 'number' },
    color: { kind: 'string' },
    sweep: { kind: 'number' },
    center: { kind: 'number' },
    thickness: { kind: 'number' },
    placement: { kind: 'string' },
    haptic: { kind: 'string' },
    key: { kind: 'string' },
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
    key: { kind: 'string' },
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
    debounce_ms: { kind: 'number' },
    haptic: { kind: 'string' },
    key: { kind: 'string' },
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
  // Includes another screen inline. `id` is a literal screen id.
  screen: {
    id: { kind: 'string', required: true },
    fetch: { kind: 'string' },
  },
  // Text drawn along the top edge of a round screen, outside the layout flow.
  curved_text: {
    value: { kind: 'string', required: true },
    color: { kind: 'string' },
    size: { kind: 'number' },
    hide_time: { kind: 'string' },
  },
};

/** Voice widget modes. */
export const VOICE_MODES = new Set(['transcript', 'raw']);

/** `fetch:` modes of a `screen` include. Absent = sources block the render. */
export const FETCH_MODES = new Set(['async']);

/**
 * `key:` of a component, the name a `weardash://widget/<key>` link opens.
 * Same charset as the watch accepts in a link (`LaunchTarget.kt`).
 */
export const WIDGET_KEY = /^[A-Za-z0-9_.-]{1,64}$/;

/**
 * A `weardash://` link: `screen/<id>` opens the app on a screen,
 * `widget/<key>` opens one control alone (quick mode). Group 1 is the kind,
 * group 2 the id. As on the watch (`LaunchTarget.parse`), the scheme and
 * the kind read in any case, and a query or a fragment is ignored; the id
 * keeps its case. Ignored does not mean free: like `java.net.URI`, the watch
 * refuses a link whose query or fragment holds a space, a brace (so any
 * `{{ expression }}`) or a stray `%`, and a button then runs its `action`.
 */
const URI_TAIL =
  "(?:[A-Za-z0-9_.!~*'();/?:@&=+$,[\\]-]|%[0-9A-Fa-f]{2}|" +
  '[^\\x00-\\xA0\\u1680\\u2000-\\u200A\\u2028\\u2029\\u202F\\u205F\\u3000])*';
export const OPEN_LINK = new RegExp(
  `^weardash://(screen|widget)/([A-Za-z0-9_.-]{1,64})(?:\\?${URI_TAIL})?(?:#${URI_TAIL})?$`,
  'i',
);

/**
 * Upper bound of `debounce_ms`. Beyond the watch's maximum wait (1.5 s after
 * the first pending change) a longer delay changes nothing.
 */
export const MAX_DEBOUNCE_MS = 1500;

/** `haptic:` of a value control: one click per step, or none. */
export const HAPTIC_MODES = ['step', 'none'];

/** Styles of an arc_slider: the arc lights up to the value, or separate dots mark it. */
export const ARC_STYLES = ['fill', 'dots'];

/**
 * Fields that only take a fixed set of values, by component type. The watch
 * falls back to the first value (its default) on anything else, so an unknown
 * value is a warning, not an error.
 */
export const ENUM_FIELDS: Record<string, Record<string, string[]>> = {
  slider: {
    haptic: HAPTIC_MODES,
    style: ['wear', 'pill', 'fin', 'steps'],
    orientation: ['horizontal', 'vertical'],
  },
  stepper: { haptic: HAPTIC_MODES },
  range_slider: {
    haptic: HAPTIC_MODES,
    style: ['fin', 'pill'],
    orientation: ['horizontal', 'vertical'],
  },
  arc_slider: {
    haptic: HAPTIC_MODES,
    placement: ['inline', 'edge'],
    style: ARC_STYLES,
  },
  arc_range: { haptic: HAPTIC_MODES, placement: ['inline', 'edge'] },
  ring_select: { haptic: HAPTIC_MODES, placement: ['inline', 'edge'] },
  xy_pad: { shape: ['square', 'wheel'], format: ['values', 'hex'] },
  swipe_confirm: { haptic: HAPTIC_MODES, placement: ['inline', 'edge'] },
};

/**
 * Controls drawn along an arc, with the opening and the middle the watch
 * gives each one when the config says nothing. All of them accept
 * `placement: edge`. Mirrors ControlComponents.kt.
 */
export const ARC_DEFAULTS: Record<
  string,
  { sweep: number; center: number; thickness: number }
> = {
  arc_slider: { sweep: 270, center: 0, thickness: 12 },
  arc_range: { sweep: 270, center: 0, thickness: 16 },
  ring_select: { sweep: 200, center: 0, thickness: 4 },
  swipe_confirm: { sweep: 120, center: 180, thickness: 30 },
};

/** `sweep`, in degrees: below 40 an arc is too short to be dragged along. */
export const ARC_SWEEP = { min: 40, max: 360 };

/** `thickness` of an arc, in dp. */
export const ARC_THICKNESS = { min: 2, max: 40 };

/** `size`: side of a dial in the list, in dp. */
export const ARC_SIZE = { min: 96, max: 220, default: 150 };

/** Edge arcs drawn on one screen: beyond this they run into each other. */
export const MAX_EDGE_CONTROLS = 3;

/** `ring_select`: beyond this the labels no longer fit on a watch. */
export const MAX_RING_OPTIONS = 8;

/** `xy_pad.size`, in dp. */
export const XY_SIZE = { min: 80, max: 180, default: 120 };

/** `swipe_confirm.threshold`: below half the track a short flick would confirm. */
export const SWIPE_THRESHOLD = { min: 0.5, max: 1, default: 0.9 };

/** An arc on a ring: degrees, clockwise from the top, around its middle. */
export type Arc = { sweep: number; center: number };

const normalizeAngle = (angle: number) => ((angle % 360) + 360) % 360;

/** Does `angle` fall on the arc, widened by `margin` degrees past each end? */
export function arcCovers(arc: Arc, angle: number, margin = 0): boolean {
  if (arc.sweep >= 360) return true;
  const along = normalizeAngle(angle - (arc.center - arc.sweep / 2));
  return along <= arc.sweep + margin || along >= 360 - margin;
}

/** Do two arcs of the same ring share any angle? Same rule as the watch. */
export function arcsOverlap(a: Arc, b: Arc): boolean {
  if (a.sweep >= 360 || b.sweep >= 360) return true;
  const ends = (arc: Arc) => [
    arc.center - arc.sweep / 2,
    arc.center + arc.sweep / 2,
  ];
  return (
    ends(b).some((angle) => arcCovers(a, angle)) ||
    ends(a).some((angle) => arcCovers(b, angle))
  );
}

/**
 * Which way the scale of an arc runs. Clockwise, except for a short arc
 * along the bottom of the screen, read left to right. Mirrors
 * `ArcGeometry.reading` in the watch's wear-controls library.
 */
export function arcReadsClockwise(arc: Arc): boolean {
  const middle = normalizeAngle(arc.center);
  return !(arc.sweep <= 180 && middle > 90 && middle < 270);
}

/** Values of `start_screen` that are not a screen id. */
export const START_SCREENS = ['home', 'last'];

/** Launcher shortcut slots declared by the watch app (`launcher_slot`). */
export const LAUNCHER_SLOTS = 3;

/** `slider` styles that can be dragged, and so can run vertically. */
export const DRAG_SLIDER_STYLES = new Set(['pill', 'fin']);

/** Joined buttons (`style: steps`): beyond this the labels no longer fit. */
export const MAX_STEP_BUTTONS = 7;

// ---- rules the watch applies, shared by the validator and the preview ----

/** A number field as the watch reads it, or its default when absent or unreadable. */
export const numberOr = (value: unknown, fallback: number): number => {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number(value);
  return Number.isNaN(n) ? fallback : n;
};

/** A boolean field as the lenient watch parser reads it: `true`, or the text `true`. */
export const isTrue = (value: unknown): boolean =>
  value === true || value === 'true';

/** Controls that hold a value, readable as `control.<key>`. Mirrors ControlValues.kt. */
export const VALUE_CONTROLS = new Set([
  'slider',
  'stepper',
  'range_slider',
  'arc_slider',
  'arc_range',
  'ring_select',
  'xy_pad',
]);

/** A `condition` that keeps a block off tiles (`!is_tile`), or on tiles only. */
export const APP_ONLY_CONDITION = /(^|[^\w])!\s*is_tile([^\w]|$)/;
export const TILE_ONLY_CONDITION = /(^|[^\w])is_tile([^\w]|$)/;

/** Screens included inside screens, at most (`MAX_SCREEN_DEPTH` on the watch). */
export const MAX_SCREEN_DEPTH = 4;

/** Degrees taken by the time and the curved text on each side of the top of a round screen. */
export const TOP_TEXT_REACH = 20;

/** The scroll indicator: centred on the right, over this many degrees on each side. */
export const INDICATOR_ANGLE = 90;
export const INDICATOR_REACH = 30;

/**
 * Tappable segments of a track on a tile, at most (`TileMetrics.MAX_TRACK_SEGMENTS`).
 * `tile_step` may ask for fewer, never for more.
 */
export const MAX_TRACK_SEGMENTS = 10;

/** Below this a segment of a thin track reads as a dot (`TileMetrics.MIN_SEGMENT`). */
const MIN_SEGMENT_DP = 14;

/** Length of a vertical track on a tile, at most (`TileMetrics.TILE_VERTICAL_MAX`). */
export const TILE_VERTICAL_MAX = 110;

/** Segments of a track `lengthDp` long on a tile: fewer on a short track (`TileMetrics.trackSegments`). */
export function trackSegments(lengthDp: number): number {
  return Math.min(
    MAX_TRACK_SEGMENTS,
    Math.max(2, Math.floor(lengthDp / MIN_SEGMENT_DP)),
  );
}

/**
 * Tappable segments of an arc of `sweep` degrees on a tile: more along the
 * edge, where the radius is larger (`TileMetrics.arcSegments`).
 */
export function arcSegments(sweep: number, edge: boolean): number {
  return Math.min(12, Math.max(3, Math.round(sweep / (edge ? 18 : 27))));
}

/**
 * Tappable positions of an arc of `sweep` degrees in `style: dots` on a
 * tile: the dots are small, twice as close as segments (`TileMetrics.arcDots`).
 */
export function arcDots(sweep: number, edge: boolean): number {
  return Math.min(16, Math.max(2, Math.round(sweep / (edge ? 9 : 13.5))));
}

/**
 * Length of a vertical slider, in dp. Capped below the height of a watch
 * screen: it takes the finger as soon as it lands, so the page must keep some
 * room to scroll. Mirrors SLIDER_VERTICAL_* in Components.kt.
 */
export const SLIDER_VERTICAL = { min: 60, max: 150, default: 110 };

/**
 * `slider.height`, in dp. The watch clamps to this range; the default is the
 * height of the Wear slider. Mirrors SLIDER_*_HEIGHT in Components.kt.
 */
export const SLIDER_HEIGHT = { min: 24, max: 96, default: 52 };

/** Default height of each horizontal slider style, in dp (`SliderC.drawnHeight`). */
export const SLIDER_STYLE_HEIGHTS: Record<string, number> = {
  wear: 52,
  fin: 52,
  pill: 36,
  steps: 44,
};

export const CONTAINERS = new Set(['column', 'row', 'box']);

/** Actions, keyed by `type:` (`http` is the default when absent). */
export const ACTIONS: Record<string, ObjectSpec> = {
  http: {
    method: { kind: 'string' },
    url: { kind: 'string', required: true },
    headers: { kind: 'stringMap' },
    body: { kind: 'json' },
    then_refresh: { kind: 'stringList' },
    // Sources the response is applied to, read as the source would read it
    then_apply: { kind: 'stringList' },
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
    // Sources updated from the changed states the service call returns
    then_apply: { kind: 'stringList' },
  },
  // Local action: writes a `state.<var>` variable, no network call.
  set: {
    var: { kind: 'string', required: true },
    value: { kind: 'string' },
    then_refresh: { kind: 'stringList' },
  },
};

/** Action type aliases accepted by the watch. */
export const ACTION_TYPE_ALIASES: Record<string, string> = {
  http: 'http',
  atv: 'atv',
  ha: 'ha',
  home_assistant: 'ha',
  set: 'set',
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
  launcher_slot: { kind: 'number' },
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
  widget: { kind: 'string' },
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
  'state',
  'start_screen',
]);

export const SECRET_NAME = /^[A-Za-z_]\w*$/;
/** A local state variable, read back as `state.<name>`. */
export const STATE_VAR = /^[A-Za-z_]\w*$/;
export const HA_SERVICE = /^\w+\.\w+$/;
