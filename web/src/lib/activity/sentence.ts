// The words for one event. The wording is fixed by contracts/fixtures/activity/cases.json, which
// the web and Android tests both run: change the table and both clients together.
import type { EventRecord, ScalarValue } from '@nexus/contracts';
import type { UiCapability } from '../../api/tolerant';
import { capabilityLabel, formatValue, humanize } from '../format';

export type Category = 'device' | 'problem' | 'people';

/** What is known around the event: names from the current device and group lists. */
export interface SentenceContext {
  deviceName?: string | undefined;
  capabilities?: readonly UiCapability[] | undefined;
  /** The device's current room. */
  room?: string | undefined;
  /** Room names by group id, for moves. */
  rooms?: ReadonlyMap<string, string> | undefined;
  /** Command events were not loaded, so a state change cannot be called the device's own. */
  alone?: boolean | undefined;
}

export interface Part {
  text: string;
  /** Set on the two names a sentence holds. */
  name?: 'actor' | 'device';
}

export type Tone = 'on' | 'off' | 'set' | 'info' | 'bad';

export interface Sentence {
  parts: Part[];
  text: string;
  /** The second line; may be empty. */
  detail: string;
  categories: Category[];
  /** The few words for the picture of the last hour. */
  short: string;
  tone: Tone;
}

/** One value change that a line, or a fold of lines, is about. */
export interface Change {
  capability: string;
  value: ScalarValue | undefined;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);

const scalar = (v: unknown): ScalarValue | undefined =>
  typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean' ? v : undefined;

const capOf = (name: string, ctx: SentenceContext) =>
  ctx.capabilities?.find((c) => c.name === name);

const labelOf = (name: string, ctx: SentenceContext) => {
  const cap = capOf(name, ctx);
  return (cap ? capabilityLabel(cap) : humanize(name)).toLowerCase();
};

const isLock = (capability: string) => /lock/i.test(capability);

function valueText(value: ScalarValue, name: string, ctx: SentenceContext): string {
  if (typeof value === 'boolean') return value ? 'on' : 'off';
  if (typeof value === 'string') return value.replace(/_/g, ' ');
  return formatValue(value, capOf(name, ctx));
}

/**
 * The values a `device.state_changed` event reports, without read-only readings when something
 * that can be set changed with them.
 */
export function stateChanges(e: EventRecord, ctx: SentenceContext): Change[] {
  const names = Array.isArray(e.payload.changed) ? e.payload.changed.map(String) : [];
  const values =
    e.payload.values && typeof e.payload.values === 'object'
      ? (e.payload.values as Record<string, unknown>)
      : {};
  const all = names.map((capability) => ({ capability, value: scalar(values[capability]) }));
  const settable = all.filter((c) => capOf(c.capability, ctx)?.writable !== false);
  return settable.length ? settable : all;
}

/** The single value an event set, or undefined when it is about something else. */
export function changeOf(e: EventRecord, ctx: SentenceContext): Change | undefined {
  if (e.type === 'command.succeeded') {
    const capability = str(e.payload.capability);
    const value = scalar(e.payload.value);
    return capability && value !== undefined ? { capability, value } : undefined;
  }
  if (e.type !== 'device.state_changed') return undefined;
  const changes = stateChanges(e, ctx);
  return changes.length === 1 && changes[0]!.value !== undefined ? changes[0] : undefined;
}

const actorPart = (name: string): Part => ({ text: name, name: 'actor' });
const t = (text: string): Part => ({ text });

function finish(
  e: EventRecord,
  parts: Part[],
  o: { detail?: string; short?: string; tone?: Tone; problem?: boolean },
): Sentence {
  // A sentence may start with "a removed device".
  const first = parts[0]!;
  if (first.name !== 'actor')
    parts[0] = { ...first, text: first.text.charAt(0).toUpperCase() + first.text.slice(1) };
  const text = parts.map((p) => p.text).join('');
  const categories: Category[] = [];
  if (e.deviceId) categories.push('device');
  if (o.problem) categories.push('problem');
  if (e.actor) categories.push('people');
  return {
    parts,
    text,
    detail: o.detail ?? '',
    categories,
    short: o.short ?? text,
    tone: o.tone ?? (o.problem ? 'bad' : 'info'),
  };
}

/** "Priya turned on Desk lamp", or "Desk lamp turned on" when nobody is named. */
function changed(
  e: EventRecord,
  change: Change,
  who: string | undefined,
  device: Part,
  ctx: SentenceContext,
): { parts: Part[]; short: string; tone: Tone } {
  const { capability, value } = change;
  const by = who === undefined ? [] : [actorPart(who)];
  if (typeof value === 'boolean' && (capability === 'power' || isLock(capability))) {
    const verb = isLock(capability)
      ? value
        ? 'locked'
        : 'unlocked'
      : value
        ? 'turned on'
        : 'turned off';
    const state = isLock(capability) ? verb : value ? 'on' : 'off';
    return {
      parts: by.length ? [...by, t(` ${verb} `), device] : [device, t(` ${verb}`)],
      short: `${device.text} ${state}`,
      tone: (isLock(capability) ? !value : value) ? 'on' : 'off',
    };
  }
  const label = labelOf(capability, ctx);
  const to = value === undefined ? undefined : valueText(value, capability, ctx);
  const tail = to === undefined ? '' : ` to ${to}`;
  return {
    parts: by.length
      ? [...by, t(' changed '), device, t(` ${label}${tail}`)]
      : [device, t(` ${label} changed${tail}`)],
    short: to === undefined ? `${humanize(label)} changed` : `${humanize(label)} ${to}`,
    tone: 'set',
  };
}

/** What the person was trying to do, for the line under a failure. */
function attempt(p: Record<string, unknown>, ctx: SentenceContext): string {
  const capability = str(p.capability);
  if (!capability) return 'change it';
  const value = scalar(p.value);
  if (isLock(capability)) {
    if (value === undefined) return 'lock or unlock it';
    return value === false || value === 'unlocked' || value === 'unlock' ? 'unlock it' : 'lock it';
  }
  if (capability === 'power') {
    if (typeof value !== 'boolean') return 'turn it on or off';
    return value ? 'turn it on' : 'turn it off';
  }
  const label = labelOf(capability, ctx);
  return value === undefined
    ? `change its ${label}`
    : `set its ${label} to ${valueText(value, capability, ctx)}`;
}

export function errorCode(p: Record<string, unknown>): string | undefined {
  const err = p.error;
  return err && typeof err === 'object' ? str((err as { code?: unknown }).code) : undefined;
}

function failure(p: Record<string, unknown>, d: Part): Part[] {
  const code = errorCode(p) ?? (p.status === 'timed_out' ? 'TIMEOUT' : undefined);
  switch (code) {
    case 'ADAPTER_TIMEOUT':
    case 'TIMEOUT':
      return [d, t(' didn’t respond')];
    case 'DEVICE_OFFLINE':
      return [d, t(' was offline')];
    case 'ADAPTER_UNAVAILABLE':
      return [d, t(' couldn’t be reached')];
    case 'ADAPTER_ERROR':
      return [d, t(' reported a problem')];
    case 'CAPABILITY_UNSUPPORTED':
      return [d, t(' can’t do that')];
    case 'CAPABILITY_READ_ONLY':
      return [d, t(' can’t be changed that way')];
    case 'VALUE_OUT_OF_RANGE':
      return [d, t(' can’t be set that high or low')];
    case 'VALIDATION_FAILED':
      return [d, t(' didn’t understand the request')];
    case 'FORBIDDEN':
      return [t('Changing '), d, t(' wasn’t allowed')];
    case 'NOT_FOUND':
      return [d, t(' couldn’t be found')];
    case 'CONFLICT':
      return [d, t(' was busy with another request')];
    case 'RATE_LIMITED':
      return [t('Too many requests for '), d];
    case 'INTERNAL':
      return [t('The hub had a problem with '), d];
    default:
      return [t('Something went wrong with '), d];
  }
}

export function describeActivity(e: EventRecord, ctx: SentenceContext = {}): Sentence {
  const p = e.payload;
  const who = e.actor?.username;
  const name = ctx.deviceName ?? str(p.name) ?? (e.deviceId ? 'a removed device' : 'a device');
  const d: Part = { text: name, name: 'device' };
  const room = ctx.room ?? '';
  /** "Priya added X" or "X was added". */
  const did = (verb: string, passive: string): Part[] =>
    who ? [actorPart(who), t(` ${verb} `), d] : [d, t(` ${passive}`)];

  switch (e.type) {
    case 'device.registered':
      return finish(e, did('added', 'was added'), { detail: room });
    case 'discovery.approved':
      return finish(e, did('added', 'was added'), { detail: 'Found on your network' });
    case 'device.updated':
      return finish(e, did('edited', 'was edited'), { detail: room });
    case 'device.removed':
      return finish(e, did('removed', 'was removed'), {});
    case 'device.moved': {
      const fromId = str(p.fromGroupId);
      const toId = str(p.toGroupId);
      const from = fromId ? ctx.rooms?.get(fromId) : undefined;
      const to = toId ? (ctx.rooms?.get(toId) ?? 'another room') : undefined;
      const short = `${name} moved`;
      if (to === undefined) {
        const room = from ?? 'its room';
        const parts = who
          ? [actorPart(who), t(' took '), d, t(` out of ${room}`)]
          : [d, t(` left ${room}`)];
        return finish(e, parts, { short });
      }
      const parts = who
        ? [actorPart(who), t(' moved '), d, t(` to ${to}`)]
        : [d, t(` moved to ${to}`)];
      return finish(e, parts, { detail: from ? `It was in ${from}` : '', short });
    }
    case 'device.state_changed': {
      const changes = stateChanges(e, ctx);
      const hidden = who || ctx.alone ? room : 'Changed at the device, not from the app';
      if (changes.length === 1) {
        const c = changed(e, changes[0]!, who, d, ctx);
        return finish(e, c.parts, { detail: hidden, short: c.short, tone: c.tone });
      }
      const list = changes
        .map(({ capability, value }) =>
          value === undefined
            ? labelOf(capability, ctx)
            : `${labelOf(capability, ctx)} ${valueText(value, capability, ctx)}`,
        )
        .join(', ');
      const parts = who ? [actorPart(who), t(' changed '), d] : [d, t(' changed')];
      return finish(e, parts, { detail: list ? humanize(list) : hidden });
    }
    case 'device.status_changed': {
      const status = str(p.status);
      if (status === 'offline')
        return finish(e, [d, t(' went offline')], {
          detail: room,
          short: `${name} offline`,
          problem: true,
        });
      if (status === 'online')
        return finish(e, [d, t(' came online')], {
          detail: room,
          short: `${name} online`,
          tone: 'on',
        });
      return finish(e, [d, t(' may be offline')], { detail: room });
    }
    case 'command.succeeded': {
      const capability = str(p.capability);
      const by = who ?? 'Someone';
      const detail = who ? room : 'It isn’t known who';
      if (!capability)
        return finish(e, [actorPart(by), t(' changed '), d], { detail, tone: 'set' });
      const c = changed(e, { capability, value: scalar(p.value) }, by, d, ctx);
      return finish(e, c.parts, { detail, short: c.short, tone: c.tone });
    }
    case 'command.failed':
      return finish(e, failure(p, d), {
        detail: `${who ?? 'Someone'} tried to ${attempt(p, ctx)}`,
        problem: true,
      });
    case 'connection.failure':
      return finish(
        e,
        e.deviceId ? [d, t(' lost its connection')] : [t('The hub had a connection problem')],
        { detail: room, problem: true },
      );
    case 'server.started':
      return finish(e, [t('The hub started')], {});
    default:
      return finish(
        e,
        e.deviceId ? [t('Something happened to '), d] : [t('Something happened on the hub')],
        { detail: room },
      );
  }
}
