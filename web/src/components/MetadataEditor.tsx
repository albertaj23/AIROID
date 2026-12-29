import { newRow, type MetaRow, type MetaType } from '../lib/metadata';

/** Key/value editor for device metadata (FR-DEV-04). */
export function MetadataEditor({
  rows,
  onChange,
}: {
  rows: readonly MetaRow[];
  onChange: (rows: MetaRow[]) => void;
}) {
  const update = (rowId: number, patch: Partial<MetaRow>) =>
    onChange(rows.map((r) => (r.rowId === rowId ? { ...r, ...patch } : r)));
  return (
    <fieldset className="meta-editor">
      <legend>Metadata</legend>
      {rows.length === 0 && <p className="muted small">No metadata.</p>}
      {rows.map((r, i) => (
        <div className="meta-row" key={r.rowId}>
          <input
            aria-label={`Metadata key ${i + 1}`}
            placeholder="key"
            maxLength={64}
            value={r.key}
            onChange={(e) => update(r.rowId, { key: e.target.value })}
          />
          <select
            aria-label={`Metadata type ${i + 1}`}
            value={r.type}
            onChange={(e) => {
              const type = e.target.value as MetaType;
              update(r.rowId, { type, value: type === 'boolean' ? 'true' : r.value });
            }}
          >
            <option value="string">Text</option>
            <option value="number">Number</option>
            <option value="boolean">Yes/No</option>
          </select>
          {r.type === 'boolean' ? (
            <select
              aria-label={`Metadata value ${i + 1}`}
              value={r.value}
              onChange={(e) => update(r.rowId, { value: e.target.value })}
            >
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          ) : (
            <input
              aria-label={`Metadata value ${i + 1}`}
              placeholder="value"
              type={r.type === 'number' ? 'number' : 'text'}
              step="any"
              maxLength={1024}
              value={r.value}
              onChange={(e) => update(r.rowId, { value: e.target.value })}
            />
          )}
          <button
            type="button"
            aria-label={`Remove metadata entry ${i + 1}`}
            onClick={() => onChange(rows.filter((x) => x.rowId !== r.rowId))}
          >
            Remove
          </button>
        </div>
      ))}
      <button
        type="button"
        onClick={() => onChange([...rows, newRow()])}
        disabled={rows.length >= 32}
      >
        Add entry
      </button>
    </fieldset>
  );
}
