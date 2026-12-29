/** UI8-03: when the Overview asks for GSAP, and what it asks of it. */
import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MOTION_KEY } from '../../src/lib/themeCore';
import { fixture } from '../mocks/fixtures';
import { installMockApi } from '../mocks/server';
import { connectRealtime, renderApp, serverPush } from './harness';

const calls = vi.hoisted(() => ({
  imported: 0,
  greetings: [] as string[],
  reveals: [] as number[],
  captures: [] as number[],
  glides: [] as string[][],
}));

vi.mock('../../src/lib/gsap/overview', () => {
  calls.imported += 1;
  const names = (cards: Element[]) => cards.map((c) => c.querySelector('h3')!.textContent!);
  return {
    gsap: { context: (fn: () => void) => (fn(), { revert: () => undefined }) },
    raiseGreeting: (el: HTMLElement) => void calls.greetings.push(el.textContent!),
    revealBelowFold: (targets: Element[]) => void calls.reveals.push(targets.length),
    capturePlaces: (cards: Element[]) => (calls.captures.push(cards.length), names(cards)),
    glide: (_from: unknown, cards: Element[]) => void calls.glides.push(names(cards)),
  };
});

installMockApi();

const search = () => screen.getByRole('searchbox', { name: 'Search devices' });

describe('Overview motion (UI8-03)', () => {
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('nexus-tour-dashboard', 'done');
    calls.greetings.length = 0;
    calls.reveals.length = 0;
    calls.captures.length = 0;
    calls.glides.length = 0;
  });

  it('[UI8-03][NFR-ACC] never loads GSAP under reduced motion', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    await screen.findByRole('article', { name: 'Bedroom Light' });
    await user.type(search(), 'hall');
    await user.click(screen.getByRole('button', { name: 'Group' }));
    expect(calls.imported).toBe(0);
  });

  it('[UI8-03] greets, reveals the three panels, and glides only when the view changes', async () => {
    localStorage.setItem(MOTION_KEY, 'full');
    const { user } = renderApp('/');
    const ws = await connectRealtime();
    await screen.findByRole('article', { name: 'Bedroom Light' });
    await waitFor(() => expect(calls.reveals).toContain(3));
    expect(calls.greetings[0]).toMatch(/^Good /);

    // A live update moves nothing.
    await serverPush(ws, fixture('DeviceUpdatedMessage.brightness'));
    expect(calls.glides).toHaveLength(0);

    // Search: captured before the change, played after it, and the caret stays in the box.
    await user.type(search(), 'hall');
    expect(calls.glides.length).toBeGreaterThan(0);
    expect(calls.glides.at(-1)).toEqual(['Hall Sensor']);
    expect(search()).toHaveFocus();
    expect(search()).toHaveValue('hall');

    // A live update after typing does not replay anything.
    const n = calls.glides.length;
    await serverPush(ws, fixture('DeviceDeletedMessage.basic'));
    await act(() => new Promise((done) => setTimeout(done, 20)));
    expect(calls.glides).toHaveLength(n);

    await user.clear(search());
    calls.glides.length = 0;
    await user.click(screen.getByRole('button', { name: 'Group' }));
    await waitFor(() => expect(calls.glides).toHaveLength(1));
    expect(screen.getByRole('button', { name: 'Group' })).toHaveFocus();
  });
});
