import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EmptyState, InlineError, LoadingSkeleton } from '../../src/components/states';

describe('shared states', () => {
  it('EmptyState: one sentence and one action', () => {
    render(
      <EmptyState action={<button type="button">Add one</button>}>Nothing here yet.</EmptyState>,
    );
    expect(screen.getByText('Nothing here yet.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add one' })).toBeInTheDocument();
  });

  it('LoadingSkeleton: a polite status with its label, shimmer static under reduced motion', () => {
    render(<LoadingSkeleton label="Loading things…" />);
    const s = screen.getByRole('status');
    expect(s).toHaveTextContent('Loading things…');
    // jsdom cannot tell the preference, which the app treats as reduced motion.
    expect(s).toHaveAttribute('data-motion', 'static');
  });

  it('LoadingSkeleton shimmers when motion is allowed', () => {
    vi.stubGlobal('matchMedia', () => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }));
    render(<LoadingSkeleton label="Loading…" />);
    expect(screen.getByRole('status')).toHaveAttribute('data-motion', 'running');
    vi.unstubAllGlobals();
  });

  it('InlineError: message verbatim, Try again only when given', async () => {
    const retry = vi.fn();
    const { rerender } = render(<InlineError message="Hub said no." />);
    expect(screen.getByRole('alert')).toHaveTextContent('Hub said no.');
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
    rerender(<InlineError message="Hub said no." onRetry={retry} />);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});
