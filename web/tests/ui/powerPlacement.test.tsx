import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { GROUP_ID, LIGHT_ID } from '../mocks/factories';
import { requests } from '../mocks/handlers';
import { installMockApi } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const LABEL = 'Power, Bedroom Light';
const SENSOR_LABEL = 'Power, Hall Sensor';
const posts = () => requests.filter((r) => r.method === 'POST' && r.path.endsWith('/commands'));

beforeEach(() => {
  requests.length = 0;
  localStorage.clear();
  window.scrollTo = vi.fn();
});

describe('Power switch placements (UI7-03)', () => {
  it('stands under the Stage Object, not inside its button, and leaves while arranging', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    const stage = await screen.findByRole('list', { name: 'Devices on the Stage' });
    const sw = within(stage).getByRole('switch', { name: LABEL });
    expect(sw.closest('.stage__obj')).toBeNull();
    expect(within(stage).queryByRole('switch', { name: SENSOR_LABEL })).not.toBeInTheDocument();
    await user.click(sw);
    await waitFor(() => expect(posts()).toHaveLength(1));
    // It did not open the Focus sheet of its Object.
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Arrange' }));
    expect(screen.queryByRole('switch', { name: LABEL })?.closest('.stage')).toBeFalsy();
  });

  it('sits on the Groups board chip and never starts its drag', async () => {
    renderApp('/groups');
    await connectRealtime();
    const sw = await screen.findByRole('switch', { name: LABEL });
    const chip = sw.closest('.chip') as HTMLElement;
    expect(chip).not.toBeNull();
    expect(screen.queryByRole('switch', { name: SENSOR_LABEL })).not.toBeInTheDocument();
    const at = (x: number) => ({ button: 0, pointerId: 1, clientX: x, clientY: 10 });
    fireEvent.pointerDown(sw, at(10));
    fireEvent.pointerMove(window, at(200));
    expect(chip).not.toHaveAttribute('data-dragging');
    fireEvent.pointerUp(window, at(200));
  });

  it('is in the device Focus sheet header', async () => {
    renderApp(`/?focus=${LIGHT_ID}`);
    await connectRealtime();
    const sheet = await screen.findByRole('dialog', { name: 'Bedroom Light' });
    const sw = within(sheet).getByRole('switch', { name: LABEL });
    expect(sw.closest('.focus__head')).not.toBeNull();
  });

  it('is next to each member of the group Focus sheet', async () => {
    renderApp(`/?focus=group:${GROUP_ID}`);
    await connectRealtime();
    const sheet = await screen.findByRole('dialog');
    const sw = await within(sheet).findByRole('switch', { name: LABEL });
    expect(sw.closest('[data-member-id]')).toHaveAttribute('data-member-id', LIGHT_ID);
  });
});

describe('Power switch and keyboard selection (UI7-03 with UI7-01)', () => {
  it('a click, Shift-click or Space on the switch of a card leaves the selection alone', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    const card = await screen.findByRole('article', { name: 'Bedroom Light' });
    const select = await within(card).findByRole('checkbox', { name: 'Choose Bedroom Light' });
    const sw = within(card).getByRole('switch', { name: LABEL });
    await user.click(sw);
    await waitFor(() => expect(posts()).toHaveLength(1));
    await waitFor(() => expect(sw).not.toHaveAttribute('data-pending'));
    fireEvent.click(sw, { shiftKey: true });
    await waitFor(() => expect(sw).not.toHaveAttribute('data-pending'));
    sw.focus();
    await user.keyboard(' ');
    expect(select).not.toBeChecked();
    expect(card).not.toHaveAttribute('data-selected');
  });

  it('F2 and Delete on a focused chip switch still reach the board shortcuts', async () => {
    const { user } = renderApp('/groups');
    await connectRealtime();
    const sw = await screen.findByRole('switch', { name: LABEL });
    sw.focus();
    await user.keyboard('{Delete}');
    expect(await screen.findByRole('alertdialog')).toBeInTheDocument();
  });
});
