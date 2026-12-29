import { FormError } from '../components/FormError';
import type { Capability, CreateDeviceRequest, SimulatorProfile } from '@nexus/contracts';
import { isUnsupported, type UiCandidate, type UiProfile } from '../api/tolerant';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { errorMessage } from '../api/errors';
import { useCanManageAny, useGroups, useServices } from '../app/hooks';
import { NetworkField } from '../components/networks/NetworkField';
import {
  CHOOSE_NETWORK,
  useCreateTarget,
  type CreateTarget,
} from '../components/networks/createTarget';
import { queryKeys } from '../app/services';
import { GroupPicker } from '../components/GroupPicker';
import { RealDevicePanel } from '../components/udp/RealDevicePanel';
import { FeatureBuilder } from '../components/capabilities/FeatureBuilder';
import { GroupedSelect, type SelectGroup } from '../components/capabilities/GroupedSelect';
import {
  UNKNOWN_DEVICE_NAME,
  buildFeatures,
  createRequestFromFeatures,
  initialValue,
  newFeature,
} from '../components/capabilities/featureModel';
import { DeviceObject } from '../components/objects/DeviceObject';
import { EmptyState, InlineError, LoadingSkeleton } from '../components/states';
import '../styles/pages-b.css';
import { CATEGORIES, capabilityLabel, categoryOf, deviceTypeLabel } from '../lib/format';
import { createRequestFromProfile } from '../lib/profiles';
import type { UiDevice } from '../api/tolerant';
import { RippleLink } from '../components/ui/RippleLink';

const UNKNOWN = '__unknown';

/** A throwaway device built from capabilities and starting values, only for the preview. */
function previewDevice(
  p: Pick<SimulatorProfile, 'type' | 'capabilities' | 'defaultState'>,
  name: string,
): UiDevice {
  const at = '2026-01-01T00:00:00.000Z';
  return {
    id: 'preview',
    name,
    type: p.type,
    status: 'online',
    connection: 'simulator',
    capabilities: p.capabilities,
    metadata: {},
    adapterConfig: {},
    groupIds: [],
    rev: 0,
    createdAt: at,
    updatedAt: at,
    state: {
      deviceId: 'preview',
      version: 0,
      reported: p.defaultState ?? {},
      desired: {},
      updatedAt: at,
    },
  } as unknown as UiDevice;
}

/** The profiles grouped by category, with "Unknown device" last. */
function typeOptions(items: readonly SimulatorProfile[]): SelectGroup[] {
  return CATEGORIES.map((c) => {
    const options = items
      .filter((p) => categoryOf(p) === c.value)
      .map((p) => ({ value: p.profile, label: p.defaultName }));
    if (c.value === 'unknown') {
      options.push({ value: UNKNOWN, label: UNKNOWN_DEVICE_NAME });
    }
    return { label: c.label, options };
  }).filter((g) => g.options.length > 0);
}

function Preview({ device, caption }: { device: UiDevice; caption: string }) {
  return (
    <figure className="profile-preview">
      <DeviceObject device={device} size="stage" />
      <figcaption>
        <span className="profile-preview__tag">Preview</span>
        <span className="muted small">{caption}</span>
      </figcaption>
    </figure>
  );
}

function capsSummary(caps: readonly { name: string; label?: string }[]): string {
  return caps.map(capabilityLabel).join(', ');
}

function isSupportedProfile(p: UiProfile): p is SimulatorProfile {
  return p.unknownType === undefined && !p.capabilities.some(isUnsupported);
}

/** The chosen groups that belong to the chosen network, and that network for the request. */
function useGroupChoice(target: CreateTarget) {
  const groups = useGroups();
  const [chosen, setGroupIds] = useState<string[]>([]);
  const groupIds = chosen.filter(
    (id) => !target.id || groups.find((g) => g.id === id)?.networkId === target.id,
  );
  const network = target.id ? { networkId: target.id } : {};
  return { groupIds, setGroupIds, network };
}

/** FR-DEV-01 / FR-SIM: register a simulated device from a server profile, or feature by feature. */
function FromProfile() {
  const { api, store } = useServices();
  const navigate = useNavigate();
  const profiles = useQuery({
    queryKey: queryKeys.profiles,
    queryFn: ({ signal }) => api.listSimulatorProfiles({ signal }),
  });
  const [selected, setSelected] = useState<string>('');
  const [name, setName] = useState('');
  const target = useCreateTarget();
  const { groupIds, setGroupIds, network } = useGroupChoice(target);
  const [rows, setRows] = useState(() => [newFeature(1)]);
  const [attempted, setAttempted] = useState(false);
  // A profile from a newer hub with a capability type this client cannot describe is not offered.
  const items = (profiles.data?.items ?? []).filter(isSupportedProfile);
  const profile: SimulatorProfile | undefined =
    selected === UNKNOWN ? undefined : (items.find((p) => p.profile === selected) ?? items[0]);
  const features = buildFeatures(rows);
  const m = useMutation({
    mutationFn: (req: CreateDeviceRequest) => api.createDevice(req),
    onSuccess: (d) => {
      store.upsertDevice(d);
      void navigate(`/devices/${d.id}`);
    },
  });

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    setAttempted(true);
    if (target.missing) return;
    if (profile)
      return m.mutate({ ...createRequestFromProfile(profile, name, groupIds), ...network });
    if (features.valid) {
      m.mutate({
        ...createRequestFromFeatures(features.capabilities, name, groupIds),
        ...network,
      });
    }
  }

  const unknownState = (caps: readonly Capability[]) =>
    Object.fromEntries(caps.map((c) => [c.name, initialValue(c)]));

  return (
    <section className="panel" aria-labelledby="add-profile">
      <h2 id="add-profile">Simulated device</h2>
      {profiles.isPending ? (
        <LoadingSkeleton label="Loading profiles…" variant="cards" rows={1} />
      ) : profiles.isError ? (
        <InlineError
          message={errorMessage(profiles.error)}
          onRetry={() => void profiles.refetch()}
        />
      ) : (
        <form className="form" onSubmit={onSubmit} noValidate={!profile}>
          <GroupedSelect
            label="Device type"
            value={profile?.profile ?? UNKNOWN}
            onChange={(v) => {
              setSelected(v);
              setAttempted(false);
              m.reset();
            }}
            groups={typeOptions(items)}
          />
          {profile ? (
            <>
              <Preview
                device={previewDevice(profile, profile.defaultName)}
                caption={`What ${profile.defaultName} will look like`}
              />
              <p className="muted small">Capabilities: {capsSummary(profile.capabilities)}</p>
            </>
          ) : (
            <>
              <FeatureBuilder
                rows={rows}
                onChange={setRows}
                errors={features.errors}
                showErrors={attempted}
              />
              <Preview
                device={previewDevice(
                  {
                    type: 'generic',
                    capabilities: features.capabilities,
                    defaultState: unknownState(features.capabilities),
                  },
                  name.trim() || UNKNOWN_DEVICE_NAME,
                )}
                caption="What this device will look like"
              />
              {features.capabilities.length > 0 && (
                <p className="muted small">Capabilities: {capsSummary(features.capabilities)}</p>
              )}
            </>
          )}
          <label className="field">
            <span>Name</span>
            <input
              maxLength={64}
              placeholder={profile?.defaultName ?? UNKNOWN_DEVICE_NAME}
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <NetworkField target={target} />
          {!target.missing && (
            <GroupPicker
              value={groupIds}
              onChange={setGroupIds}
              legend="Group (optional)"
              networkId={target.id}
            />
          )}
          {attempted && target.missing && <FormError message={CHOOSE_NETWORK} />}
          {attempted && !profile && !features.valid && (
            <FormError message="Fix the features above, then add the device." />
          )}
          {m.error && <FormError message={errorMessage(m.error)} />}
          <button type="submit" className="btn-primary" disabled={m.isPending}>
            {m.isPending ? 'Adding…' : 'Add device'}
          </button>
        </form>
      )}
    </section>
  );
}

function CandidateRow({ candidate }: { candidate: UiCandidate }) {
  const { api, store, toasts } = useServices();
  const qc = useQueryClient();
  const [approving, setApproving] = useState(false);
  const [name, setName] = useState(candidate.name);
  const target = useCreateTarget();
  const { groupIds, setGroupIds, network } = useGroupChoice(target);
  const refresh = () => qc.invalidateQueries({ queryKey: queryKeys.candidates });
  const approve = useMutation({
    mutationFn: () => {
      const body: { name?: string; groupIds?: string[]; networkId?: string } = { ...network };
      if (name.trim() && name.trim() !== candidate.name) body.name = name.trim();
      if (groupIds.length) body.groupIds = groupIds;
      return api.approveCandidate(candidate.id, body);
    },
    onSuccess: (d) => {
      store.upsertDevice(d);
      toasts.push('success', `${d.name} was added.`);
      void refresh();
    },
  });
  const reject = useMutation({
    mutationFn: () => api.rejectCandidate(candidate.id),
    onSuccess: () => void refresh(),
  });
  const error = approve.error ?? reject.error;
  const busy = approve.isPending || reject.isPending;

  return (
    <li className="candidate" aria-label={candidate.name}>
      <div className="candidate__head">
        <strong>{candidate.name}</strong>
        <span className="muted">
          {deviceTypeLabel(candidate)} · via {candidate.source}
        </span>
      </div>
      <p className="muted small">Capabilities: {capsSummary(candidate.capabilities)}</p>
      {approving ? (
        <form
          className="form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!target.missing) approve.mutate();
          }}
        >
          <label className="field">
            <span>Name</span>
            <input required maxLength={64} value={name} onChange={(e) => setName(e.target.value)} />
          </label>
          <NetworkField target={target} />
          {!target.missing && (
            <GroupPicker
              value={groupIds}
              onChange={setGroupIds}
              legend="Group (optional)"
              networkId={target.id}
            />
          )}
          <div className="actions">
            <button type="submit" className="btn-primary" disabled={busy}>
              {approve.isPending ? 'Approving…' : 'Confirm approval'}
            </button>
            <button type="button" onClick={() => setApproving(false)} disabled={busy}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <div className="actions">
          <button type="button" className="btn-primary" onClick={() => setApproving(true)}>
            Approve
          </button>
          <button type="button" onClick={() => reject.mutate()} disabled={busy}>
            {reject.isPending ? 'Rejecting…' : 'Reject'}
          </button>
        </div>
      )}
      {error && <FormError message={errorMessage(error)} />}
    </li>
  );
}

/** FR-DISC-05: discovered devices are manageable only after explicit approval. */
function FromDiscovery() {
  const { api } = useServices();
  const qc = useQueryClient();
  const candidates = useQuery({
    queryKey: queryKeys.candidates,
    queryFn: ({ signal }) => api.listCandidates({ signal }),
  });
  const scan = useMutation({
    mutationFn: () => api.scanDiscovery({}),
    onSuccess: (res) => qc.setQueryData(queryKeys.candidates, res),
  });
  const pending = (candidates.data?.items ?? []).filter((c) => c.status === 'pending');

  return (
    <section className="panel" aria-labelledby="add-discovery">
      <div className="page-head">
        <h2 id="add-discovery">Discovered devices</h2>
        <button type="button" onClick={() => scan.mutate()} disabled={scan.isPending}>
          {scan.isPending ? 'Scanning…' : 'Scan for devices'}
        </button>
      </div>
      {scan.error && <FormError message={errorMessage(scan.error)} />}
      {candidates.isPending ? (
        <LoadingSkeleton label="Loading candidates…" rows={2} />
      ) : candidates.isError ? (
        <InlineError
          message={errorMessage(candidates.error)}
          onRetry={() => void candidates.refetch()}
        />
      ) : pending.length === 0 ? (
        <EmptyState>No devices waiting for approval. Run a scan to look for some.</EmptyState>
      ) : (
        <ul className="candidates">
          {pending.map((c) => (
            <CandidateRow key={c.id} candidate={c} />
          ))}
        </ul>
      )}
    </section>
  );
}

export function AddDevicePage() {
  // ADR-0013: only an admin provisions real devices (the hub refuses anyone else).
  const isAdmin = useCanManageAny();
  return (
    <div className="page-b page-add">
      <div className="page-head">
        <div>
          <p className="crumb">
            <RippleLink to="/">Devices</RippleLink> /
          </p>
          <h1>Add a device</h1>
        </div>
      </div>
      <div className="two-col">
        <FromProfile />
        <FromDiscovery />
      </div>
      {isAdmin && <RealDevicePanel />}
    </div>
  );
}
