/**
 * Device fields on analytics events, so robot traffic (Play pre-launch / Firebase Test Lab devices, emulators, sideloads,
 * PR test builds) can be left out of the numbers. Contract: ~/.claude/threads/robot-tagging-1225.md.
 *
 * Six optional keys, each accepted at the top level of the request body (applies to every event in the batch) and on each
 * event (the event's own value wins). All nullable: old app versions that send none keep working, and a value of the wrong
 * type is stored as null, never a 400.
 *   device_model text, sdk_int int, installer text, is_test_lab bool, robot_suspect bool, prtest bool
 * robot_suspect is recomputed here: client value OR known robot model OR installer set and not Play OR is_test_lab.
 *
 * Pure (no env, no database) so it can be unit-tested.
 */

export const PLAY_INSTALLER = 'com.android.vending';
const MAX_TEXT = 100;

export interface DeviceColumns {
  device_model: string | null;
  sdk_int: number | null;
  installer: string | null;
  is_test_lab: boolean | null;
  robot_suspect: boolean | null;
  prtest: boolean | null;
}

const text = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  return s ? s.slice(0, MAX_TEXT) : null;
};

const int = (v: unknown): number | null => {
  if (typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 10000) return v;
  if (typeof v === 'string' && /^\d{1,5}$/.test(v.trim())) return Number(v.trim());
  return null;
};

const bool = (v: unknown): boolean | null => {
  if (typeof v === 'boolean') return v;
  if (v === 'true') return true;
  if (v === 'false') return false;
  return null;
};

const COERCE: { [K in keyof DeviceColumns]: (v: unknown) => DeviceColumns[K] } = {
  device_model: text,
  sdk_int: int,
  installer: text,
  is_test_lab: bool,
  robot_suspect: bool,
  prtest: bool,
};

export const DEVICE_KEYS = Object.keys(COERCE) as (keyof DeviceColumns)[];

const isPlainObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** The model may come as Build.MODEL ("OnePlus8Pro") or "<MANUFACTURER> <MODEL>" ("OnePlus OnePlus8Pro"): both match. */
const modelForms = (model: string): string[] => {
  const m = model.trim().toLowerCase();
  const i = m.indexOf(' ');
  return i > 0 ? [m, m.slice(i + 1)] : [m];
};

/** Known robot devices (Play pre-launch report / Test Lab fleet, emulators). Same rule as the analytics_events_real view. */
export function isKnownRobotModel(model: unknown, sdkInt: unknown): boolean {
  if (typeof model !== 'string' || !model.trim()) return false;
  for (const m of modelForms(model)) {
    if (['oneplus8pro', 'in2025', 'in2023'].includes(m) && sdkInt === 30) return true;
    if (m === 'pixel 8 pro' && (sdkInt === 30 || sdkInt === 33 || sdkInt === 35)) return true;
    if (m === 'hry-lx1t' || m === 'a0001') return true;
    if (m.startsWith('sdk_gphone') || m.startsWith('generic') || m.startsWith('qemu') || m.includes('emulator')) return true;
  }
  return false;
}

/** Whether the request carried any device key (top level or on any event), whatever its value. */
export function hasDeviceKeys(body: unknown, events: unknown[] = []): boolean {
  const carries = (o: unknown) => isPlainObject(o) && DEVICE_KEYS.some((k) => Object.prototype.hasOwnProperty.call(o, k));
  return carries(body) || events.some(carries);
}

/** Device columns for one event: the event's own values win over the batch's top-level ones. */
export function deviceColumns(body: unknown, event: unknown): DeviceColumns {
  const top = isPlainObject(body) ? body : {};
  const ev = isPlainObject(event) ? event : {};
  const out = {} as Record<keyof DeviceColumns, unknown>;
  for (const k of DEVICE_KEYS) {
    const own = COERCE[k](ev[k]);
    out[k] = own !== null ? own : COERCE[k](top[k]);
  }
  const cols = out as DeviceColumns;
  if (DEVICE_KEYS.some((k) => cols[k] !== null)) {
    cols.robot_suspect =
      cols.robot_suspect === true ||
      isKnownRobotModel(cols.device_model, cols.sdk_int) ||
      (cols.installer !== null && cols.installer !== PLAY_INSTALLER) ||
      cols.is_test_lab === true;
  }
  return cols;
}
