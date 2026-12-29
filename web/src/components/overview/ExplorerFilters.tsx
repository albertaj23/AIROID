// Search box, "Show" category dropdown and filter chips above the explorer (docs/design 9.4), with a
// live result count and one action to clear everything.
import { useId } from 'react';
import { CATEGORIES, type Category } from '../../lib/format';
import { GroupedSelect } from '../capabilities/GroupedSelect';
import {
  NO_FILTER,
  STATUS_CHIPS,
  isFiltering,
  resultText,
  type ExplorerFilter,
} from './explorerFilter';

function ChipRow<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null;
  options: readonly { value: T; label: string }[];
  onChange: (v: T | null) => void;
}) {
  if (options.length === 0) return null;
  return (
    <div className="chips" role="group" aria-label={label}>
      <span className="chips__label" aria-hidden="true">
        {label.replace('Filter by ', '')}
      </span>
      <button
        type="button"
        className="chip"
        aria-pressed={value === null}
        onClick={() => onChange(null)}
      >
        All
      </button>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          className="chip"
          aria-pressed={value === o.value}
          onClick={() => onChange(value === o.value ? null : o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function ExplorerFilters({
  filter,
  onChange,
  counts,
  groups,
  shown,
  total,
}: {
  filter: ExplorerFilter;
  onChange: (f: ExplorerFilter) => void;
  /** Loaded devices per category, shown in the dropdown. */
  counts: Record<Category, number>;
  groups: readonly { id: string; name: string }[];
  shown: number;
  total: number;
}) {
  const searchId = useId();
  const filtering = isFiltering(filter);
  return (
    <div className="explorer-filters">
      <div className="explorer-filters__top">
        <label className="explorer-search" htmlFor={searchId}>
          <span className="visually-hidden">Search devices</span>
          <input
            id={searchId}
            type="search"
            placeholder="Search devices"
            autoComplete="off"
            value={filter.query}
            onChange={(e) => onChange({ ...filter, query: e.target.value })}
          />
        </label>
        <GroupedSelect
          label="Show"
          inline
          value={filter.show ?? 'all'}
          onChange={(v) => onChange({ ...filter, show: v === 'all' ? null : (v as Category) })}
          groups={[
            { options: [{ value: 'all', label: 'All', meta: String(total) }] },
            {
              label: 'By category',
              options: CATEGORIES.map((c) => ({ ...c, meta: String(counts[c.value]) })),
            },
          ]}
        />
        <p className="explorer-count mono" role="status" aria-live="polite">
          {resultText(shown, total, filtering)}
        </p>
        {filtering && (
          <button type="button" className="explorer-clear" onClick={() => onChange(NO_FILTER)}>
            Clear filters
          </button>
        )}
      </div>
      <ChipRow
        label="Filter by status"
        value={filter.status}
        options={STATUS_CHIPS}
        onChange={(status) => onChange({ ...filter, status })}
      />
      <ChipRow
        label="Filter by group"
        value={filter.group}
        options={groups.map((g) => ({ value: g.id, label: g.name }))}
        onChange={(group) => onChange({ ...filter, group })}
      />
    </div>
  );
}
