/**
 * The emailed links (ADR-0014): /join/:token and /reset/:token. Public pages. The token stays in
 * the URL and in request bodies only; it is never printed, stored or logged.
 */
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useNavigate, useParams } from 'react-router';
import { ApiError, isApiError } from '../api/errors';
import { useAuth, useServices } from '../app/hooks';
import { queryKeys } from '../app/services';
import { AuthFrame } from '../components/AuthFrame';
import { GONE_COPY, JOIN_COPY, RESET_COPY, type SceneCopy } from '../components/auth/copy';
import { useAuthScene, useSceneReport } from '../components/auth/sceneContext';
import { FormError } from '../components/FormError';
import { PASSWORDS_DIFFER, PasswordFields } from '../components/PasswordFields';
import { NavButton } from '../components/ui/NavButton';
import { absoluteTime } from '../lib/format';
import { formErrorText } from '../lib/formErrors';
import { canStartGoogle, GOOGLE_ELSEWHERE } from '../lib/google';

export const LINK_GONE = 'This link has expired or was used — ask your admin to resend it.';
export const PASSWORD_RESET_DONE = 'Your password was changed and every session was signed out.';

/** Used, expired, replaced, or not even a token: all the same to the person holding the link. */
function isGone(e: unknown): boolean {
  return isApiError(e) && [400, 404, 410].includes(e.status);
}

const GONE = new ApiError(410, 'GONE', LINK_GONE);

function Card({ title, copy, children }: { title: string; copy: SceneCopy; children: ReactNode }) {
  return (
    <AuthFrame {...copy}>
      <section className="card login" aria-labelledby="link-title">
        <h1 id="link-title">{title}</h1>
        {children}
      </section>
    </AuthFrame>
  );
}

function SignInLink() {
  return (
    <p className="small">
      <NavButton to="/login" size="sm">
        Go to sign in
      </NavButton>
    </p>
  );
}

function useLinkInfo(kind: 'join' | 'reset', token: string) {
  const { api } = useServices();
  return useQuery({
    queryKey: queryKeys.accountLink(kind, token),
    queryFn: () => (kind === 'join' ? api.getJoinInfo({ token }) : api.getPasswordReset({ token })),
    retry: false,
    staleTime: Infinity,
    gcTime: 0,
  });
}

/** The title and body while the link is being checked, or cannot be used. */
function LinkProblem({
  title,
  copy,
  error,
  retry,
}: {
  title: string;
  copy: SceneCopy;
  error: unknown;
  retry: () => void;
}) {
  return (
    <Card title={title} copy={error !== null && isGone(error) ? GONE_COPY : copy}>
      {error === null ? (
        <p role="status">Checking your link…</p>
      ) : isGone(error) ? (
        <>
          <p role="alert" className="error">
            {LINK_GONE}
          </p>
          <SignInLink />
        </>
      ) : (
        <>
          <FormError message={formErrorText(error)} />
          <button type="button" onClick={retry}>
            Try again
          </button>
        </>
      )}
    </Card>
  );
}

/** Two new-password fields and a submit button; `submit` throws to show the hub's message. */
function NewPasswordForm({
  label,
  action,
  busyText,
  submit,
  onGone,
}: {
  label: string;
  action: string;
  busyText: string;
  submit: (password: string) => Promise<void>;
  onGone: () => void;
}) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useSceneReport(busy, error);
  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (password !== confirm) {
      setError(PASSWORDS_DIFFER);
      return;
    }
    setBusy(true);
    try {
      await submit(password);
    } catch (err) {
      setBusy(false);
      if (isApiError(err) && err.status === 410) onGone();
      else setError(formErrorText(err));
    }
  }

  return (
    <form aria-label={action} onSubmit={(e) => void onSubmit(e)}>
      <PasswordFields
        label={label}
        password={password}
        confirm={confirm}
        onPassword={setPassword}
        onConfirm={setConfirm}
      />
      <FormError message={error} />
      <button type="submit" className="btn-primary" disabled={busy}>
        {busy ? busyText : action}
      </button>
    </form>
  );
}

function JoinGoogle({ token }: { token: string }) {
  const { api } = useServices();
  const setup = useQuery({
    queryKey: queryKeys.setup,
    queryFn: ({ signal }) => api.getSetupStatus({ signal }),
  });
  if (!setup.data) return null;
  const google = setup.data.google;
  if (!google) return <p className="muted small">Google sign-in is not set up on this hub.</p>;
  if (!google.web || !canStartGoogle()) return <p className="muted small">{GOOGLE_ELSEWHERE}</p>;
  return (
    <>
      <p className="auth-or muted small">or</p>
      <a className="btn auth-google" href={api.googleStartUrl(token)}>
        Continue with Google
      </a>
    </>
  );
}

export function JoinPage() {
  const { token = '' } = useParams();
  const { auth } = useServices();
  const state = useAuth();
  const navigate = useNavigate();
  const info = useLinkInfo('join', token);
  const [joining, setJoining] = useState(false);
  const [gone, setGone] = useState(false);
  const scene = useAuthScene();
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  const title = 'Join this hub';

  if (state.status === 'checking')
    return <LinkProblem title={title} copy={JOIN_COPY} error={null} retry={() => {}} />;
  if (gone || info.isError)
    return (
      <LinkProblem
        title={title}
        copy={JOIN_COPY}
        error={gone ? GONE : info.error}
        retry={() => void info.refetch()}
      />
    );
  if (!info.data)
    return <LinkProblem title={title} copy={JOIN_COPY} error={null} retry={() => {}} />;

  // Never swap one person's session for another's behind their back.
  if (state.status === 'authenticated' && !joining)
    return (
      <Card title={title} copy={JOIN_COPY}>
        <p>
          This browser is signed in as <strong>{state.user?.username}</strong>. Sign out to accept
          the invitation for <strong>{info.data.name}</strong>.
        </p>
        <button type="button" className="btn-primary" onClick={() => void auth.logout()}>
          Sign out and continue
        </button>
      </Card>
    );

  return (
    <Card title={title} copy={JOIN_COPY}>
      <dl className="kv">
        <div>
          <dt>Username</dt>
          <dd>{info.data.name}</dd>
        </div>
        <div>
          <dt>Email</dt>
          <dd>{info.data.email}</dd>
        </div>
        <div>
          <dt>Link expires</dt>
          <dd>{absoluteTime(info.data.expiresAt)}</dd>
        </div>
      </dl>
      <p className="muted small">
        You will sign in with this username and the password you choose.
      </p>
      <NewPasswordForm
        label="Password"
        action="Join"
        busyText="Joining…"
        onGone={() => {
          setJoining(false);
          setGone(true);
        }}
        submit={async (password) => {
          setJoining(true);
          try {
            await auth.join(token, password);
          } catch (e) {
            setJoining(false);
            throw e;
          }
          // The room lights up first, unless the person has already gone elsewhere.
          if (!alive.current) return;
          await scene.succeed();
          if (!alive.current) return;
          // Replaces the entry, so the used link leaves the history.
          void navigate('/', { replace: true });
        }}
      />
      <JoinGoogle token={token} />
    </Card>
  );
}

export function ResetPasswordPage() {
  const { token = '' } = useParams();
  const { api, auth } = useServices();
  const state = useAuth();
  const info = useLinkInfo('reset', token);
  const [done, setDone] = useState(false);
  const [gone, setGone] = useState(false);
  const scene = useAuthScene();
  const title = 'Set a new password';

  if (done)
    return (
      <Card title={title} copy={RESET_COPY}>
        <p className="notice notice--ok" role="status">
          {PASSWORD_RESET_DONE} Sign in with your new password.
        </p>
        <SignInLink />
      </Card>
    );
  if (gone || info.isError)
    return (
      <LinkProblem
        title={title}
        copy={RESET_COPY}
        error={gone ? GONE : info.error}
        retry={() => void info.refetch()}
      />
    );
  if (!info.data)
    return <LinkProblem title={title} copy={RESET_COPY} error={null} retry={() => {}} />;

  return (
    <Card title={title} copy={RESET_COPY}>
      <p>
        For <strong>{info.data.name}</strong> ({info.data.email}). The link expires{' '}
        {absoluteTime(info.data.expiresAt)}.
      </p>
      <p className="muted small">This signs you out on every browser and phone.</p>
      <NewPasswordForm
        label="New password"
        action="Set new password"
        busyText="Saving…"
        onGone={() => setGone(true)}
        submit={async (password) => {
          await api.completePasswordReset({ token, password });
          // This browser's session (if it was theirs) is gone now; someone else's stays.
          if (state.status === 'authenticated' && state.user?.username === info.data.name)
            await auth.logout();
          void scene.succeed();
          setDone(true);
        }}
      />
    </Card>
  );
}
