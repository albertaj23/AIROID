import { Link } from 'react-router';

/** Opens in a new tab, so whatever is typed into the form stays. */
export function PrivacyLink() {
  return (
    <p className="auth-privacy small">
      <Link to="/privacy" target="_blank" rel="noopener">
        Privacy<span className="visually-hidden"> (opens in a new tab)</span>
      </Link>
    </p>
  );
}
