// ADR-0015: when access is taken away, say so if it closed what was on screen. The open sheet of a
// hidden device is closed by the Overview itself; a hidden device's own page is left here.
import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useServices } from '../app/hooks';

export function AccessNotices() {
  const { onRevoked, toasts } = useServices();
  const navigate = useNavigate();
  const location = useLocation();
  const at = useRef(location);
  useEffect(() => {
    at.current = location;
  });
  useEffect(
    () =>
      onRevoked(({ devices, groups }) => {
        const { pathname, search } = at.current;
        const pageId = /^\/devices\/([^/]+)/.exec(pathname)?.[1];
        const focus = new URLSearchParams(search).get('focus');
        const shown =
          devices.find((d) => d.id === pageId || d.id === focus) ??
          groups.find((g) => `group:${g.id}` === focus);
        if (!shown) return;
        toasts.push('info', `${shown.name} is no longer shared with you.`);
        if (pageId) void navigate('/', { replace: true });
      }),
    [onRevoked, toasts, navigate],
  );
  return null;
}
