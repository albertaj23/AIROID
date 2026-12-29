import type { UiDevice } from '../../api/tolerant';

/** Members are shown by name; the id breaks ties. */
export const byName = (a: UiDevice, b: UiDevice): number =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
