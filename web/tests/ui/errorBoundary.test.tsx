/** UI6-02: the error boundary for render errors and for a chart chunk that fails to load. */
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../../src/components/ErrorBoundary';
import { EChart } from '../../src/components/charts/EChart';

const hub = vi.hoisted(() => ({ up: false }));

vi.mock('../../src/components/charts/EChartImpl', () => ({
  get default() {
    if (!hub.up) throw new TypeError('Failed to fetch dynamically imported module: x');
    return () => <div data-testid="canvas" />;
  },
}));

beforeEach(() => {
  hub.up = false;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('ErrorBoundary (UI6-02)', () => {
  it('shows a render error with "Try again" and "Reload page", and resets', async () => {
    let broken = true;
    function Page() {
      if (broken) throw new Error('boom');
      return <p>fine</p>;
    }
    render(
      <ErrorBoundary variant="app">
        <Page />
      </ErrorBoundary>,
    );
    expect(screen.getByRole('alert')).toHaveFocus();
    expect(screen.getByText('Something went wrong while showing it.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Reload page' })).toBeInTheDocument();
    broken = false;
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(screen.getByText('fine')).toBeInTheDocument();
  });

  it('keeps a failed chart chunk inside its frame, and one retry recovers every chart', async () => {
    render(
      <>
        {['first', 'second'].map((name) => (
          <div key={name} role="img" aria-label={name}>
            <EChart option={{}} />
          </div>
        ))}
        <p>rest of the page</p>
      </>,
    );
    await waitFor(() => expect(screen.getAllByText("This chart couldn't load.")).toHaveLength(2));
    expect(screen.getByText('rest of the page')).toBeInTheDocument();
    // A button must not sit inside an image.
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getAllByRole('status')[0]).not.toHaveFocus();

    hub.up = true;
    await userEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0]!);
    await waitFor(() => expect(screen.getAllByTestId('canvas')).toHaveLength(2));
    expect(screen.getByRole('img', { name: 'first' })).toBeInTheDocument();
  });
});
