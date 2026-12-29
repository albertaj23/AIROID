import { Suspense, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router';
import { DeviceManagerOnly, HubAdminOnly, ManagerOnly } from '../auth/AdminOnly';
import { NetworkGate } from '../auth/NetworkGate';
import { RequireAuth } from '../auth/RequireAuth';
import { AuthScene } from '../components/auth/AuthScene';
import { GoogleResult } from '../components/accounts/GoogleResult';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { Layout } from '../components/Layout';
import { PageSkeleton } from '../components/shell/PageSkeleton';
import { DashboardPage } from '../pages/DashboardPage';
import { LoginPage } from '../pages/LoginPage';
import { lazyWithRetry } from '../lib/lazyRetry';

// Every page except sign-in and Overview is its own chunk (docs/design 12).
const AddDevicePage = lazyWithRetry(
  () => import('../pages/AddDevicePage'),
  (m) => m.AddDevicePage,
);
const ConnectPage = lazyWithRetry(
  () => import('../pages/ConnectPage'),
  (m) => m.ConnectPage,
);
const DeviceDetailPage = lazyWithRetry(
  () => import('../pages/DeviceDetailPage'),
  (m) => m.DeviceDetailPage,
);
const EditDevicePage = lazyWithRetry(
  () => import('../pages/EditDevicePage'),
  (m) => m.EditDevicePage,
);
const EventsPage = lazyWithRetry(
  () => import('../pages/EventsPage'),
  (m) => m.EventsPage,
);
const GroupsPage = lazyWithRetry(
  () => import('../pages/GroupsPage'),
  (m) => m.GroupsPage,
);
const NotFoundPage = lazyWithRetry(
  () => import('../pages/NotFoundPage'),
  (m) => m.NotFoundPage,
);
const AccountPage = lazyWithRetry(
  () => import('../pages/AccountPage'),
  (m) => m.AccountPage,
);
const AdminUsersPage = lazyWithRetry(
  () => import('../pages/AdminUsersPage'),
  (m) => m.AdminUsersPage,
);
const UserGroupsPage = lazyWithRetry(
  () => import('../pages/UserGroupsPage'),
  (m) => m.UserGroupsPage,
);
const JoinPage = lazyWithRetry(
  () => import('../pages/AccountLinkPages'),
  (m) => m.JoinPage,
);
const ResetPasswordPage = lazyWithRetry(
  () => import('../pages/AccountLinkPages'),
  (m) => m.ResetPasswordPage,
);

const ForgotPasswordPage = lazyWithRetry(
  () => import('../pages/ForgotPasswordPage'),
  (m) => m.ForgotPasswordPage,
);
const GoogleSignupPage = lazyWithRetry(
  () => import('../pages/GoogleSignupPage'),
  (m) => m.GoogleSignupPage,
);
const VerifyEmailPage = lazyWithRetry(
  () => import('../pages/VerifyEmailPage'),
  (m) => m.VerifyEmailPage,
);
const PrivacyPage = lazyWithRetry(
  () => import('../pages/PrivacyPage'),
  (m) => m.PrivacyPage,
);
const SignupPage = lazyWithRetry(
  () => import('../pages/SignupPage'),
  (m) => m.SignupPage,
);
const WelcomePage = lazyWithRetry(
  () => import('../pages/WelcomePage'),
  (m) => m.WelcomePage,
);
const NetworksPage = lazyWithRetry(
  () => import('../pages/NetworksPage'),
  (m) => m.NetworksPage,
);
const NetworkPage = lazyWithRetry(
  () => import('../pages/NetworkPage'),
  (m) => m.NetworkPage,
);

// Development only: the production build drops the import with the route.
const DesignGalleryPage = import.meta.env.DEV
  ? lazyWithRetry(
      () => import('../pages/DesignGalleryPage'),
      (m) => m.DesignGalleryPage,
    )
  : () => null;

/** A failure stays inside the page area, and another URL starts clean. */
function RouteBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return (
    <ErrorBoundary variant="route" resetKey={pathname}>
      {children}
    </ErrorBoundary>
  );
}

/** A lazy page with a content-shaped skeleton while its chunk loads. */
const page = (el: ReactNode) => (
  <RouteBoundary>
    <Suspense fallback={<PageSkeleton />}>{el}</Suspense>
  </RouteBoundary>
);

export function AppRoutes() {
  return (
    <Routes>
      {/* The signed-out scene stays mounted while its card changes (design 22.3). */}
      <Route element={<AuthScene />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/join/:token" element={page(<JoinPage />)} />
        <Route path="/reset/:token" element={page(<ResetPasswordPage />)} />
        <Route path="/signup" element={page(<SignupPage />)} />
        <Route path="/signup/google" element={page(<GoogleSignupPage />)} />
        <Route path="/forgot" element={page(<ForgotPasswordPage />)} />
        <Route path="/verify/:token" element={page(<VerifyEmailPage />)} />
        {/* Signed in but in no network. In the scene, so sign-up flows into it. */}
        <Route path="/welcome" element={page(<WelcomePage />)} />
      </Route>
      {/* Public, and read at length: outside the scene and outside the sign-in gate. */}
      <Route path="/privacy" element={page(<PrivacyPage />)} />
      {/* Invite codes left the UI (ADR-0014); old bookmarks still land somewhere useful. */}
      <Route path="/register" element={<Navigate to="/login" replace />} />
      <Route element={<RequireAuth />}>
        <Route
          element={
            <>
              <GoogleResult />
              <NetworkGate>
                <Layout />
              </NetworkGate>
            </>
          }
        >
          <Route
            index
            element={
              <RouteBoundary>
                <DashboardPage />
              </RouteBoundary>
            }
          />
          <Route
            path="devices/new"
            element={<ManagerOnly to="/">{page(<AddDevicePage />)}</ManagerOnly>}
          />
          <Route path="devices/:id" element={page(<DeviceDetailPage />)} />
          <Route
            path="devices/:id/edit"
            element={<DeviceManagerOnly to="..">{page(<EditDevicePage />)}</DeviceManagerOnly>}
          />
          <Route path="groups" element={page(<GroupsPage />)} />
          <Route path="events" element={page(<EventsPage />)} />
          <Route path="connect" element={page(<ConnectPage />)} />
          <Route path="account" element={page(<AccountPage />)} />
          <Route path="networks" element={page(<NetworksPage />)} />
          <Route path="networks/:id" element={page(<NetworkPage />)} />
          <Route
            path="admin/users"
            element={<HubAdminOnly to="/">{page(<AdminUsersPage />)}</HubAdminOnly>}
          />
          <Route
            path="admin/user-groups"
            element={<ManagerOnly to="/">{page(<UserGroupsPage />)}</ManagerOnly>}
          />
          <Route path="admin/invites" element={<Navigate to="/admin/users" replace />} />
          {import.meta.env.DEV && <Route path="design" element={page(<DesignGalleryPage />)} />}
          <Route path="*" element={page(<NotFoundPage />)} />
        </Route>
      </Route>
    </Routes>
  );
}
