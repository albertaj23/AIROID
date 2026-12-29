// Which network something new goes into. Asked only when the switcher shows several administered
// networks; otherwise there is just one answer.
import type { CreateTarget } from './createTarget';

export function NetworkField({ target }: { target: CreateTarget }) {
  if (target.networks.length < 2) return null;
  return (
    <label className="field">
      <span>Network</span>
      <select required value={target.id ?? ''} onChange={(e) => target.pick(e.target.value)}>
        <option value="" disabled>
          Choose a network
        </option>
        {target.networks.map((n) => (
          <option key={n.id} value={n.id}>
            {n.name}
          </option>
        ))}
      </select>
    </label>
  );
}
