import { useId, useState, type ReactNode } from 'react';
import './charts.css';

export interface DataTable {
  caption: string;
  head: string[];
  rows: (string | number)[][];
}

export interface ChartFrameProps {
  title: string;
  /** Exactly what the chart covers, e.g. "Last 120 events · since 09:14". */
  coverage: string;
  /** Screen-reader summary, e.g. "12 succeeded, 2 failed". */
  summary: string;
  table: DataTable;
  /** Shown instead of the chart when there is not enough data. */
  empty?: string;
  /** The canvas; not rendered at all while `empty` is set. */
  children?: ReactNode;
  /** Text shown beside the canvas (counts as real text, not only colour). */
  aside?: ReactNode;
  className?: string;
}

function EmptyArt() {
  return (
    <svg className="chart-empty__art" viewBox="0 0 96 48" aria-hidden="true" focusable="false">
      <path d="M6 42h84" className="chart-empty__line" />
      <rect x="14" y="30" width="10" height="12" rx="3" className="chart-empty__bar" />
      <rect x="32" y="22" width="10" height="20" rx="3" className="chart-empty__bar" />
      <rect x="50" y="26" width="10" height="16" rx="3" className="chart-empty__bar" />
      <rect x="68" y="14" width="10" height="28" rx="3" className="chart-empty__bar" />
    </svg>
  );
}

export function ChartFrame(p: ChartFrameProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const tableId = `${id}-table`;
  const empty = p.empty !== undefined;
  const table = (
    <table>
      <caption>{p.table.caption}</caption>
      <thead>
        <tr>
          {p.table.head.map((h) => (
            <th key={h} scope="col">
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {p.table.rows.map((r, i) => (
          <tr key={i}>
            {r.map((c, j) =>
              j === 0 ? (
                <th key={j} scope="row">
                  {c}
                </th>
              ) : (
                <td key={j}>{c}</td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <figure className={`chart-frame ${p.className ?? ''}`.trim()}>
      <figcaption className="chart-frame__head">
        <h3 className="chart-frame__title">{p.title}</h3>
        <span className="chart-frame__coverage">{p.coverage}</span>
      </figcaption>
      {empty ? (
        <div className="chart-empty">
          <EmptyArt />
          <p>{p.empty}</p>
        </div>
      ) : (
        <>
          <div className="chart-frame__body">
            <div className="chart-frame__plot" role="img" aria-label={p.summary}>
              {p.children}
            </div>
            {p.aside ? <div className="chart-frame__aside">{p.aside}</div> : null}
          </div>
          <button
            type="button"
            className="chart-frame__toggle"
            aria-expanded={open}
            aria-controls={tableId}
            onClick={() => setOpen((o) => !o)}
          >
            {open ? 'Hide data' : 'Show data'}
          </button>
          <div id={tableId} className={open ? 'chart-frame__table' : 'visually-hidden'}>
            {table}
          </div>
        </>
      )}
    </figure>
  );
}
