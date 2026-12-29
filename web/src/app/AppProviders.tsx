import { QueryClientProvider } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { spring } from '../lib/motionTokens';
import { ThemeProvider } from '../lib/theme';
import { useMotionPreference } from '../lib/themeCore';
import { ServicesContext, useAuth } from './hooks';
import type { AppServices } from './services';
import { delegateRipples } from '../components/ui/ripple';

/** Starts the realtime connection while the user is signed in, and stops it on sign-out. */
function RealtimeBridge({ services }: { services: AppServices }) {
  const { status } = useAuth();
  useEffect(() => {
    if (status !== 'authenticated') return;
    return services.startRealtime();
  }, [status, services]);
  return null;
}

/** Checks the session once on startup (GET /auth/me). */
function AuthBootstrap({ services }: { services: AppServices }) {
  useEffect(() => {
    void services.auth.check();
  }, [services]);
  return null;
}

// `m.` components everywhere: the animation and layout features load after first paint, so they
// stay out of the initial bundle (design 12).
const loadMotionFeatures = () =>
  import('../components/shell/motionFeatures').then((mod) => mod.default);

/** Motion honours the OS setting and the in-app Motion preference (design 7.2). */
function MotionRoot({ children }: { children: ReactNode }) {
  const { reduced } = useMotionPreference();
  return (
    <MotionConfig reducedMotion={reduced ? 'always' : 'user'} transition={spring.soft}>
      <LazyMotion features={loadMotionFeatures}>{children}</LazyMotion>
    </MotionConfig>
  );
}

/** The click ripple of the CSS-styled buttons (design 20.4): one delegated listener. */
function ButtonRipples() {
  useEffect(() => delegateRipples(), []);
  return null;
}

export function AppProviders({
  services,
  children,
}: {
  services: AppServices;
  children: ReactNode;
}) {
  return (
    <ServicesContext.Provider value={services}>
      <QueryClientProvider client={services.queryClient}>
        <AuthBootstrap services={services} />
        <RealtimeBridge services={services} />
        <ButtonRipples />
        <ThemeProvider>
          <MotionRoot>
            {/* The last resort: route and chart boundaries catch closer to the failure. */}
            <ErrorBoundary variant="app">{children}</ErrorBoundary>
          </MotionRoot>
        </ThemeProvider>
      </QueryClientProvider>
    </ServicesContext.Provider>
  );
}
