/** What a member sees on an admin page: the hub's own 403 message (ADR-0008). */
export function Forbidden({ title, message }: { title: string; message: string }) {
  return (
    <section aria-labelledby="forbidden-title">
      <div className="page-head">
        <h1 id="forbidden-title">{title}</h1>
      </div>
      <div className="panel" role="alert">
        <h2>Admins only</h2>
        <p>{message}</p>
        <p className="muted small">Ask an admin of this hub if you need access.</p>
      </div>
    </section>
  );
}
