// Pure logic for group actions (docs/design/AIROID_DESIGN.md 18.3, ADR-0011): what a group can do,
// the preview sentence, the per-member result state machine and the summary line. No React here.
import type { CommandRecord, GroupCommandResponse, ScalarValue } from '@nexus/contracts';
import type { UiCapability, UiDevice } from '../../api/tolerant';
import { capabilityLabel, humanize } from '../../lib/format';

/** More eligible devices than this need a confirmation before the command is sent (18.3). */
export const CONFIRM_ABOVE = 5;

// ---- what a group can do ----

interface BaseAction {
  capability: string;
  label: string;
  /** Members that can write this capability. */
  eligible: number;
}
export interface NumericAction extends BaseAction {
  kind: 'numeric';
  min: number;
  max: number;
  step: number;
  unit?: string | undefined;
}
export interface EnumAction extends BaseAction {
  kind: 'enum';
  /** Values every eligible member accepts. */
  values: string[];
}
export interface GroupActionPlan {
  /** Present when at least one member can write `power`. */
  power?: { eligible: number };
  numeric: NumericAction[];
  enums: EnumAction[];
}

const writable = (d: UiDevice, name: string): UiCapability | undefined =>
  d.capabilities.find((c) => c.name === name && c.writable && c.type !== 'unsupported');

/** Which actions to offer: only capabilities that at least one member can write (18.3). */
export function planGroupActions(members: readonly UiDevice[]): GroupActionPlan {
  const plan: GroupActionPlan = { numeric: [], enums: [] };
  const names: string[] = [];
  for (const d of members) {
    for (const c of d.capabilities) {
      if (c.writable && c.type !== 'unsupported' && !names.includes(c.name)) names.push(c.name);
    }
  }
  for (const name of names) {
    const caps = members
      .map((d) => writable(d, name))
      .filter((c): c is UiCapability => c !== undefined);
    if (name === 'power') {
      const n = caps.filter((c) => c.type === 'boolean').length;
      if (n > 0) plan.power = { eligible: n };
      continue;
    }
    const nums = caps.filter((c) => c.type === 'integer' || c.type === 'number');
    if (nums.length > 0) {
      const ranged = nums as Extract<UiCapability, { type: 'integer' | 'number' }>[];
      const min = Math.max(...ranged.map((c) => c.min));
      const max = Math.min(...ranged.map((c) => c.max));
      if (min <= max) {
        const integer = ranged.every((c) => c.type === 'integer');
        const step = Math.max(...ranged.map((c) => c.step ?? 1));
        plan.numeric.push({
          kind: 'numeric',
          capability: name,
          label: capabilityLabel(ranged[0]!),
          eligible: ranged.length,
          min,
          max,
          step: integer ? Math.max(1, Math.round(step)) : step,
          unit: ranged[0]!.unit,
        });
      }
      continue;
    }
    const enums = caps.filter((c) => c.type === 'enum') as Extract<
      UiCapability,
      { type: 'enum' }
    >[];
    if (enums.length > 0) {
      const shared = enums[0]!.values.filter((v) => enums.every((c) => c.values.includes(v)));
      if (shared.length > 0) {
        plan.enums.push({
          kind: 'enum',
          capability: name,
          label: capabilityLabel(enums[0]!),
          eligible: enums.length,
          values: shared,
        });
      }
    }
  }
  return plan;
}

// ---- the preview sentence ----

const NOUNS: Record<string, [string, string]> = {
  light: ['light', 'lights'],
  switch: ['switch', 'switches'],
  plug: ['plug', 'plugs'],
  sensor: ['sensor', 'sensors'],
  thermostat: ['thermostat', 'thermostats'],
  speaker: ['speaker', 'speakers'],
};

/** "light"/"lights" when all devices share a known type, else "device"/"devices". */
export function deviceNoun(devices: readonly UiDevice[], n: number = devices.length): string {
  const types = new Set(devices.map((d) => (d.unknownType ? 'x' : d.type)));
  const pair = types.size === 1 ? NOUNS[[...types][0]!] : undefined;
  return (pair ?? ['device', 'devices'])[n === 1 ? 0 : 1];
}

export interface Preview {
  eligible: number;
  skipped: number;
  /** True when the command needs a confirmation first (more than CONFIRM_ABOVE devices). */
  needsConfirm: boolean;
  text: string;
}

function shown(value: ScalarValue, unit?: string): string {
  if (unit === '%') return `${value}%`;
  return unit ? `${value} ${unit}` : String(value);
}

/**
 * "Sets brightness to 60% on 3 lights. 2 devices don't have brightness and are skipped."
 * `capability` is the capability name; members that cannot write it are skipped (18.3).
 */
export function previewGroupAction(
  members: readonly UiDevice[],
  capability: string,
  value: ScalarValue,
  unit?: string,
): Preview {
  const eligibleDevices = members.filter((d) => writable(d, capability));
  const eligible = eligibleDevices.length;
  const skipped = members.length - eligible;
  const label = humanize(capability).toLowerCase();
  const noun = deviceNoun(eligibleDevices);
  let text: string;
  if (eligible === 0) text = `No device in this group can set ${label}.`;
  else if (capability === 'power' && typeof value === 'boolean') {
    text = `Turns ${value ? 'on' : 'off'} ${eligible} ${noun}.`;
  } else text = `Sets ${label} to ${shown(value, unit)} on ${eligible} ${noun}.`;
  if (eligible > 0 && skipped > 0) {
    text += ` ${skipped} ${skipped === 1 ? "device doesn't" : "devices don't"} have ${label} and ${
      skipped === 1 ? 'is' : 'are'
    } skipped.`;
  }
  return { eligible, skipped, needsConfirm: eligible > CONFIRM_ABOVE, text };
}

// ---- group status line ----

/** "3 on · 1 offline" for a panel header; counts only real reported state. Empty → ''. */
export function groupStatusSummary(members: readonly UiDevice[]): string {
  if (members.length === 0) return '';
  let on = 0;
  let off = 0;
  let online = 0;
  let offline = 0;
  for (const d of members) {
    if (d.status === 'offline') {
      offline += 1;
      continue;
    }
    const p = d.state?.reported?.['power'];
    if (p === true) on += 1;
    else if (p === false) off += 1;
    else online += 1;
  }
  const parts: string[] = [];
  if (on) parts.push(`${on} on`);
  if (off) parts.push(`${off} off`);
  if (online) parts.push(`${online} online`);
  if (offline) parts.push(`${offline} offline`);
  return parts.length ? parts.join(' · ') : `${members.length} unknown`;
}

// ---- results: one state machine per member ----

/** waiting = submitted, command still pending. The others are final. */
export type MemberState = 'waiting' | 'succeeded' | 'failed' | 'timed_out' | 'rejected' | 'skipped';

export interface MemberResult {
  deviceId: string;
  name: string;
  state: MemberState;
  /** Command id, for submitted members. */
  commandId?: string;
  /** Why it failed or was skipped, in words. */
  message?: string;
}

/** Final = nothing more will change for this member. Skipped members were never submitted. */
export const isFinalState = (s: MemberState): boolean => s !== 'waiting';
export const isFailedState = (s: MemberState): boolean =>
  s === 'failed' || s === 'timed_out' || s === 'rejected';

function reasonWords(record: CommandRecord): string {
  const err = record.error;
  if (err?.code === 'DEVICE_OFFLINE') return 'device offline';
  if (record.status === 'timed_out') return 'no answer in time';
  const msg = err?.message?.trim().replace(/\.$/, '');
  if (msg) return msg.charAt(0).toLowerCase() + msg.slice(1);
  return record.status === 'rejected' ? 'rejected' : 'failed';
}

/**
 * One member's result from the group response item and its latest command record (the live one
 * from the store when available). A member never moves backwards: final stays final.
 */
type GroupCommandItem = GroupCommandResponse['items'][number];

export function memberResult(
  item: GroupCommandItem,
  record: CommandRecord | undefined,
  name: string,
  capabilityName: string,
): MemberResult {
  const label = humanize(capabilityName).toLowerCase();
  if (item.outcome === 'skipped') {
    return {
      deviceId: item.deviceId,
      name,
      state: 'skipped',
      message: item.reason === 'read_only' ? `${label} is read-only` : `no ${label}`,
    };
  }
  const rec = record ?? item.command;
  if (!rec) return { deviceId: item.deviceId, name, state: 'waiting' };
  const base = { deviceId: item.deviceId, name, commandId: rec.id };
  switch (rec.status) {
    case 'pending':
      return { ...base, state: 'waiting' };
    case 'succeeded':
      return { ...base, state: 'succeeded' };
    default:
      return { ...base, state: rec.status, message: reasonWords(rec) };
  }
}

/** All members of a group response. `nameOf` falls back to the device id's tail when unknown. */
export function groupResults(
  response: GroupCommandResponse,
  commands: Readonly<Record<string, CommandRecord>>,
  nameOf: (deviceId: string) => string | undefined,
  capabilityName: string,
): MemberResult[] {
  return response.items.map((item) => {
    const live = item.command ? commands[item.command.id] : undefined;
    return memberResult(item, live, nameOf(item.deviceId) ?? 'Unknown device', capabilityName);
  });
}

export interface GroupSummary {
  /** Members that were sent a command. */
  submitted: number;
  succeeded: number;
  failed: number;
  waiting: number;
  skipped: number;
  /** True only when every submitted member has a final result. Never earlier (18.3). */
  finished: boolean;
  text: string;
}

const MAX_NAMED_FAILURES = 3;

/**
 * "4 of 5 done · 1 failed (Porch light: device offline)". While members are still waiting the
 * line says "finished", not "done": the group is only done when every submitted member is final.
 */
export function summarizeResults(items: readonly MemberResult[]): GroupSummary {
  const count = (pred: (s: MemberState) => boolean) => items.filter((i) => pred(i.state)).length;
  const submitted = items.filter((i) => i.state !== 'skipped').length;
  const succeeded = count((s) => s === 'succeeded');
  const failed = count(isFailedState);
  const waiting = count((s) => s === 'waiting');
  const skipped = count((s) => s === 'skipped');
  const finished = waiting === 0;
  const tail: string[] = [];

  let head: string;
  if (submitted === 0) {
    head = skipped > 0 ? 'Nothing was sent' : 'No devices in this group';
  } else if (!finished) {
    const final = succeeded + failed;
    head = final === 0 ? `Sending to ${submitted}…` : `${final} of ${submitted} finished`;
    tail.push(`${waiting} waiting`);
  } else {
    head =
      failed === 0
        ? submitted === 1
          ? '1 done'
          : `All ${submitted} done`
        : `${succeeded} of ${submitted} done`;
  }
  if (failed > 0) {
    const named = items.filter((i) => isFailedState(i.state));
    const shownNames = named
      .slice(0, MAX_NAMED_FAILURES)
      .map((i) => `${i.name}: ${i.message ?? 'failed'}`)
      .join('; ');
    const more =
      named.length > MAX_NAMED_FAILURES ? ` and ${named.length - MAX_NAMED_FAILURES} more` : '';
    tail.push(`${failed} failed (${shownNames}${more})`);
  }
  if (skipped > 0) tail.push(`${skipped} skipped`);
  return {
    submitted,
    succeeded,
    failed,
    waiting,
    skipped,
    finished,
    text: [head, ...tail].join(' · '),
  };
}

/** Text for one member row. */
export function memberStateText(r: MemberResult): string {
  switch (r.state) {
    case 'waiting':
      return 'Waiting…';
    case 'succeeded':
      return 'Done';
    case 'skipped':
      return `Skipped (${r.message ?? 'not supported'})`;
    case 'timed_out':
      return `Timed out (${r.message ?? 'no answer in time'})`;
    case 'rejected':
      return `Rejected (${r.message ?? 'rejected'})`;
    default:
      return `Failed (${r.message ?? 'failed'})`;
  }
}
