import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { errorMessage } from '../api/errors';
import { useAuth, useIsHubAdmin, useServices } from '../app/hooks';
import { activeOf, hasNoNetwork } from '../app/network';
import type { MembershipNews } from '../app/membershipNews';
import { PendingEmail } from '../components/accounts/PendingEmail';
import { AuthFrame } from '../components/AuthFrame';
import { WELCOME_COPY } from '../components/auth/copy';
import { useAuthScene } from '../components/auth/sceneContext';
import { FormError } from '../components/FormError';
import { CreateFlow } from '../components/networks/CreateFlow';
import { JoinFlow } from '../components/networks/JoinFlow';
import { ToastViewport } from '../components/ToastViewport';
import { adminsFor } from '../lib/pendingAdmins';
import '../styles/networks.css';

type Step = 'doors' | 'join' | 'create';

/**
 * Where an account in no network lands: join one, or create one. Also how an account in a network
 * gets a second one (`/welcome?add`). A pending request waits here and enters by itself.
 */
export function WelcomePage() {
  const { api, auth, memberships } = useServices();
  const state = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const adding = params.has('add');
  const ownerOfHub = useIsHubAdmin();
  const { succeed } = useAuthScene();
  const [step, setStep] = useState<Step>('doors');
  const [news, setNews] = useState<MembershipNews | null>(null);
  const [error, setError] = useState<string | null>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const joinDoor = useRef<HTMLButtonElement>(null);
  const createDoor = useRef<HTMLButtonElement>(null);
  const cameFrom = useRef<Step>('doors');

  useEffect(() => memberships.subscribe(setNews), [memberships]);

  // Focus lands on the heading, or back on the door that was opened.
  useEffect(() => {
    if (step !== 'doors') return;
    if (cameFrom.current === 'join') joinDoor.current?.focus();
    else if (cameFrom.current === 'create') createDoor.current?.focus();
    else title.current?.focus();
  }, [step, state.status]);

  if (state.status === 'checking') {
    return (
      <div className="auth-scene__wait" role="status">
        Checking your session…
      </div>
    );
  }
  if (state.status !== 'authenticated') return <Navigate to="/login" replace />;
  const list = state.access?.networks ?? [];
  // A flow that is open finishes itself: the new join code is shown only there, and joining has
  // its own way in.
  if (!hasNoNetwork(state.access) && !adding && step === 'doors')
    return <Navigate to="/" replace />;

  const pending = list.filter((n) => n.status === 'pending');
  const open = (next: Step) => {
    cameFrom.current = next;
    setStep(next);
    setNews(null);
  };
  const enter = async () => {
    await succeed();
    void navigate('/', { replace: true });
  };

  async function withdraw(networkId: string) {
    setError(null);
    try {
      await memberships.expectLoss(networkId, () =>
        api.removeNetworkMember(networkId, state.user!.id),
      );
      await auth.refreshUser();
      title.current?.focus();
    } catch (e) {
      setError(errorMessage(e));
    }
  }

  return (
    <AuthFrame {...WELCOME_COPY}>
      <section className="card login welcome" aria-labelledby="welcome-title">
        <h1 id="welcome-title" ref={title} tabIndex={-1}>
          {adding ? 'Another network' : `Welcome, ${state.user?.username}`}
        </h1>
        <PendingEmail title="Check your email" />
        {news && news.kind !== 'approved' && (
          <p className="notice" role="status">
            {news.message}
          </p>
        )}
        {step === 'doors' && (
          <>
            {pending.map((n) => (
              <div key={n.id} className="waiting">
                <span className="waiting__pulse" aria-hidden="true" />
                <p role="status">
                  Waiting for {adminsFor(state.user!.id, n.id)} to approve you to join{' '}
                  <strong>{n.name}</strong>. You go in by yourself when they do.
                </p>
                <button type="button" onClick={() => void withdraw(n.id)}>
                  Withdraw request
                </button>
              </div>
            ))}
            <FormError message={error} />
            <p className="muted">
              {adding
                ? 'Join one with its code, or create one of your own.'
                : 'A network is a set of devices and the people who share them. You are not in one yet.'}
            </p>
            <div className="doors">
              <button ref={joinDoor} type="button" className="door" onClick={() => open('join')}>
                <span className="door__name">Join a network</span>
                <span className="door__line">You have a join code from its admin.</span>
              </button>
              <button
                ref={createDoor}
                type="button"
                className="door"
                onClick={() => open('create')}
              >
                <span className="door__name">Create a network</span>
                <span className="door__line">
                  {ownerOfHub
                    ? 'You own this hub: just name it.'
                    : 'You have a hub code from the hub’s owner.'}
                </span>
              </button>
            </div>
          </>
        )}
        {step === 'join' && (
          <JoinFlow
            onCancel={() => setStep('doors')}
            onJoined={(m) => {
              if (m.status === 'active') void enter();
              else {
                cameFrom.current = 'doors';
                setStep('doors');
              }
            }}
          />
        )}
        {step === 'create' && (
          <CreateFlow onCancel={() => setStep('doors')} onDone={() => void enter()} />
        )}
        <p className="welcome__foot small">
          {adding ? (
            <Link to="/networks">Back to your networks</Link>
          ) : activeOf(list).length > 0 ? null : (
            <>
              {ownerOfHub && <Link to="/admin/users">Hub accounts and codes</Link>}
              <Link to="/account">Your account</Link>
              <button type="button" className="linklike" onClick={() => void auth.logout()}>
                Sign out
              </button>
            </>
          )}
        </p>
      </section>
      <ToastViewport />
    </AuthFrame>
  );
}
