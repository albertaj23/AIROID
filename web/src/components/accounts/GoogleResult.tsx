import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useServices } from '../../app/hooks';
import { googleErrorText } from '../../lib/google';

/**
 * Linking Google ends with the hub redirecting to `/?google=linked` or `/?google_error=…`: say
 * what happened and go to the Account page, which shows the linked state.
 */
export function GoogleResult() {
  const { toasts } = useServices();
  const location = useLocation();
  const navigate = useNavigate();
  const params = new URLSearchParams(location.search);
  const linked = location.pathname === '/' && params.get('google') === 'linked';
  const error = location.pathname === '/' ? params.get('google_error') : null;

  useEffect(() => {
    if (!linked && !error) return;
    if (error) toasts.push('error', googleErrorText(error), 'google-link');
    else toasts.push('success', 'Google account linked.', 'google-link');
    void navigate('/account', { replace: true });
  }, [linked, error, toasts, navigate]);

  return null;
}
