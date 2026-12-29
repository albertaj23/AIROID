// Content-shaped placeholder shown while a lazy route chunk loads (never a spinner).
import './shell.css';

export function PageSkeleton() {
  return (
    <div className="page-skeleton" role="group" aria-label="Loading page" aria-busy="true">
      <div className="page-skeleton__bar page-skeleton__title" />
      <div className="page-skeleton__bar page-skeleton__sub" />
      <div className="page-skeleton__grid">
        <div className="page-skeleton__bar page-skeleton__card" />
        <div className="page-skeleton__bar page-skeleton__card" />
        <div className="page-skeleton__bar page-skeleton__card" />
      </div>
    </div>
  );
}
