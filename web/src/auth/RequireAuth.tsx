import { Navigate, Outlet, useLocation } from 'react-router';
import { useAuth, useServices } from '../app/hooks';

/** Protected routes: wait for GET /auth/me, then render or send to /login. */
export function RequireAuth() {
  const state = useAuth();
  const { auth } = useServices();
  const location = useLocation();
  if (state.status === 'checking') {
    return (
      <div className="centered" role="status">
        Checking your session…
      </div>
    );
  }
  if (state.status === 'unreachable') {
    return (
      <div className="centered">
        <div className="card">
          <h1>Cannot reach the hub</h1>
          <p>{state.notice ?? 'The AIROID hub did not answer.'}</p>
          <button type="button" onClick={() => void auth.check()}>
            Try again
          </button>
        </div>
      </div>
    );
  }
  if (state.status === 'unauthenticated') {
    // A failed Google round trip lands inside the app; keep its reason for the sign-in page.
    const reason = new URLSearchParams(location.search).get('google_error');
    const to = reason ? `/login?google_error=${encodeURIComponent(reason)}` : '/login';
    return <Navigate to={to} replace state={{ from: location.pathname }} />;
  }
  return <Outlet />;
}
