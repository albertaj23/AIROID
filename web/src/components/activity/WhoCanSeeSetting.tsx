// "Who can see activity" on the network page, for its admins. Each choice is saved at once; the
// hub decides, so a refusal puts the control back and says why.
import type { ActivityAccess, MyNetwork, NetworkMember } from '@nexus/contracts';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useServices } from '../../app/hooks';
import { queryKeys } from '../../app/services';
import { formErrorText } from '../../lib/formErrors';
import { FormError } from '../FormError';

export function WhoCanSeeSetting({ network }: { network: MyNetwork }) {
  const { api } = useServices();
  const queryClient = useQueryClient();
  const members = useQuery({
    queryKey: queryKeys.networkMembers(network.id),
    queryFn: ({ signal }) => api.listNetworkMembers(network.id, { signal }),
  });
  // What the person just picked, shown while the hub is being told.
  const [picked, setPicked] = useState<ActivityAccess | null>(null);
  const [switched, setSwitched] = useState<Readonly<Record<string, boolean>>>({});
  const [error, setError] = useState<string | null>(null);
  // The switches stay while the list is asked again (`access.changed` empties it).
  const [known, setKnown] = useState<readonly NetworkMember[] | undefined>(undefined);
  if (members.data && members.data.items !== known) setKnown(members.data.items);
  const list = members.data?.items ?? known;
  const saved = network.activityAccess;
  // A hub before 2.4.0 says nothing and would refuse the change.
  if (!saved) return null;
  const access = picked ?? saved;
  const active = (list ?? []).filter((m) => m.status === 'active');
  const others = active.filter((m) => m.role !== 'admin');

  async function choose(next: ActivityAccess) {
    setError(null);
    setPicked(next);
    try {
      await api.updateNetwork(network.id, { activityAccess: next });
      await queryClient.invalidateQueries({ queryKey: queryKeys.networks });
    } catch (e) {
      setError(`Not saved. ${formErrorText(e)}`);
    } finally {
      setPicked(null);
    }
  }

  async function allow(member: NetworkMember, on: boolean) {
    setError(null);
    setSwitched((s) => ({ ...s, [member.userId]: on }));
    try {
      await api.updateNetworkMember(network.id, member.userId, { canSeeActivity: on });
      await members.refetch();
    } catch (e) {
      setError(`${member.username} was not changed. ${formErrorText(e)}`);
    } finally {
      setSwitched(({ [member.userId]: _done, ...rest }) => rest);
    }
  }

  const isOn = (m: NetworkMember) => switched[m.userId] ?? m.canSeeActivity === true;
  const summary =
    access === 'admins'
      ? 'Only admins can see activity.'
      : access === 'chosen'
        ? 'Admins, and the people switched on, can see activity.'
        : active.length
          ? `All ${active.length} people in ${network.name} can see activity.`
          : `Everyone in ${network.name} can see activity.`;

  const option = (value: ActivityAccess, title: string, about: string) => (
    <label className="seeopt">
      <input
        type="radio"
        name={`activity-${network.id}`}
        value={value}
        checked={access === value}
        disabled={picked !== null}
        aria-describedby={`activity-${value}`}
        aria-label={title}
        onChange={() => void choose(value)}
      />
      <span>
        {title}
        <span className="muted small" id={`activity-${value}`}>
          {about}
        </span>
      </span>
    </label>
  );

  return (
    <section className="panel" aria-labelledby="see-title">
      <h2 id="see-title">Who can see activity</h2>
      <p className="muted">
        Activity shows when people are home or away. Admins can always see it, and it is always
        recorded.
      </p>
      <fieldset className="seeopts">
        <legend className="visually-hidden">Who can see activity</legend>
        {option(
          'members',
          `Everyone in ${network.name}`,
          'People see activity for the devices they can use.',
        )}
        {option('chosen', 'People I choose', 'Pick them below.')}
        {access === 'chosen' && (
          <ul className="seepeople" aria-label="People who can see activity">
            {!list && members.isPending && <li role="status">Loading people…</li>}
            {!list && members.isError && <li>The list of people could not be loaded.</li>}
            {list && others.length === 0 && (
              <li className="muted small">There is nobody to choose yet.</li>
            )}
            {others.map((m) => (
              <li key={m.userId}>
                <label>
                  <span className="netname">{m.username}</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={isOn(m)}
                    disabled={m.userId in switched}
                    onChange={(e) => void allow(m, e.target.checked)}
                  />
                </label>
              </li>
            ))}
          </ul>
        )}
        {option('admins', 'Only admins', 'Others can still see and control their devices.')}
      </fieldset>
      <p className="muted small" role="status">
        {summary}
      </p>
      <FormError message={error} />
    </section>
  );
}
