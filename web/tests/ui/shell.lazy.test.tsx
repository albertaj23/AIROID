/** UI2-04: lazy routes show a content-shaped skeleton, then the page. */
import { screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { installMockApi } from '../mocks/server';
import { renderApp } from './harness';

installMockApi();

const gate = vi.hoisted(() => {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release() };
});

// The Events chunk stays "loading" until the test releases it.
vi.mock('../../src/pages/EventsPage', async (importOriginal) => {
  await gate.promise;
  return importOriginal();
});

describe('Lazy routes (UI2-04)', () => {
  it('[UI2-04] shows the page skeleton (no spinner) while a chunk loads, then the page', async () => {
    renderApp('/events');
    const skeleton = await screen.findByRole('group', { name: 'Loading page' });
    expect(skeleton).toHaveAttribute('aria-busy', 'true');
    expect(screen.queryByRole('progressbar')).not.toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Activity', level: 1 })).not.toBeInTheDocument();

    gate.release();
    expect(await screen.findByRole('heading', { name: 'Activity', level: 1 })).toBeInTheDocument();
    expect(screen.queryByRole('group', { name: 'Loading page' })).not.toBeInTheDocument();
  });
});
