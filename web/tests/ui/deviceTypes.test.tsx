import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { GroupedSelect } from '../../src/components/capabilities/GroupedSelect';
import { requests } from '../mocks/handlers';
import { installMockApi } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const GROUPS = [
  { options: [{ value: 'all', label: 'All', meta: '3' }] },
  {
    label: 'By category',
    options: [
      { value: 'lights', label: 'Lights' },
      { value: 'sensors', label: 'Sensors' },
      { value: 'speakers', label: 'Speakers' },
    ],
  },
];

function Harness({ onChange }: { onChange: (v: string) => void }) {
  const [value, setValue] = useState('all');
  return (
    <GroupedSelect
      label="Show"
      value={value}
      groups={GROUPS}
      onChange={(v) => {
        setValue(v);
        onChange(v);
      }}
    />
  );
}

describe('GroupedSelect keyboard and a11y (UI7-02)', () => {
  const setup = () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<Harness onChange={onChange} />);
    const box = screen.getByRole('combobox', { name: 'Show' });
    const active = () =>
      document.getElementById(box.getAttribute('aria-activedescendant') ?? '')?.textContent;
    return { onChange, user, box, active };
  };

  it('opens with Enter, moves with the arrows, chooses with Enter', async () => {
    const { user, box, active, onChange } = setup();
    expect(box).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument();
    await user.tab();
    await user.keyboard('{Enter}');
    expect(box).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('listbox', { name: 'Show' })).toBeVisible();
    expect(screen.getByRole('group', { name: 'By category' })).toBeInTheDocument();
    expect(screen.getByRole('option', { name: /All/ })).toHaveAttribute('aria-selected', 'true');
    expect(active()).toBe('All3');
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowUp}{ArrowDown}');
    expect(active()).toBe('Sensors');
    await user.keyboard('{Enter}');
    expect(onChange).toHaveBeenCalledWith('sensors');
    expect(box).toHaveAttribute('aria-expanded', 'false');
    expect(box).toHaveFocus();
    expect(box).toHaveTextContent('Sensors');
  });

  it('opens with Space, jumps with Home/End, closes with Escape without choosing', async () => {
    const { user, box, active, onChange } = setup();
    await user.tab();
    await user.keyboard(' ');
    expect(box).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{End}');
    expect(active()).toBe('Speakers');
    await user.keyboard('{Home}');
    expect(active()).toBe('All3');
    await user.keyboard('{ArrowDown}{Escape}');
    expect(box).toHaveAttribute('aria-expanded', 'false');
    expect(box).not.toHaveAttribute('aria-activedescendant');
    expect(onChange).not.toHaveBeenCalled();
  });

  it('type-ahead matches what was typed, and a repeated letter cycles', async () => {
    const { user, active } = setup();
    await user.tab();
    await user.keyboard('s');
    expect(active()).toBe('Sensors');
    await user.keyboard('s');
    expect(active()).toBe('Speakers');
    await user.keyboard('{Escape}');
    await new Promise((r) => setTimeout(r, 550));
    await user.keyboard('li');
    expect(active()).toBe('Lights');
  });

  it('a click opens it and chooses an option', async () => {
    const { user, box, onChange } = setup();
    await user.click(box);
    await user.click(screen.getByRole('option', { name: 'Lights' }));
    expect(onChange).toHaveBeenCalledWith('lights');
    expect(box).toHaveAttribute('aria-expanded', 'false');
  });
});

const explorer = async () => {
  await screen.findByRole('article', { name: 'Hall Sensor' });
  return within(document.getElementById('devices')!);
};

describe('Explorer "Show" (UI7-02)', () => {
  it('lists every category with its count and filters the explorer', async () => {
    const { user } = renderApp('/');
    await connectRealtime();
    const ex = await explorer();
    await user.click(ex.getByRole('combobox', { name: 'Show' }));
    expect(ex.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'All2',
      'Lights1',
      'Plugs and switches0',
      'Sensors1',
      'Thermostats0',
      'Speakers0',
      'Unknown devices0',
    ]);
    await user.click(ex.getByRole('option', { name: /^Sensors/ }));
    expect(ex.getByRole('region', { name: 'Sensors' })).toBeInTheDocument();
    expect(ex.queryByRole('region', { name: 'Lights' })).not.toBeInTheDocument();
    await user.click(ex.getByRole('button', { name: 'Clear filters' }));
    expect(ex.getByRole('combobox', { name: 'Show' })).toHaveTextContent('All');
    expect(ex.getAllByRole('article')).toHaveLength(2);
  });

  it('starts from ?show= and keeps it when the grouping changes', async () => {
    const { user } = renderApp('/?show=lights');
    await connectRealtime();
    await screen.findByRole('article', { name: 'Bedroom Light' });
    const ex = within(document.getElementById('devices')!);
    expect(ex.getByRole('combobox', { name: 'Show' })).toHaveTextContent('Lights');
    expect(ex.getByRole('status')).toHaveTextContent('Showing 1 of 2 devices');
    await user.click(ex.getByRole('button', { name: 'Group' }));
    expect(ex.getByRole('combobox', { name: 'Show' })).toHaveTextContent('Lights');
    expect(ex.queryByRole('article', { name: 'Hall Sensor' })).not.toBeInTheDocument();
  });
});

describe('Unknown device with your own features (UI7-02)', () => {
  const open = async () => {
    const app = renderApp('/devices/new');
    await connectRealtime();
    const panel = within(await screen.findByRole('region', { name: 'Simulated device' }));
    const type = await panel.findByRole('combobox', { name: 'Device type' });
    await app.user.click(type);
    const options = panel.getAllByRole('option');
    expect(options.at(-1)).toHaveTextContent('Unknown device');
    await app.user.click(options.at(-1)!);
    return { ...app, panel };
  };
  const feature = (panel: ReturnType<typeof within>, n: number) =>
    within(panel.getByRole('group', { name: `Feature ${n}` }));
  const names = (panel: ReturnType<typeof within>) =>
    panel
      .getAllByRole('textbox', { name: 'Feature name' })
      .map((i: HTMLElement) => (i as HTMLInputElement).value);
  const posts = () => requests.filter((r) => r.method === 'POST' && r.path.endsWith('/devices'));

  it('adds, reorders (buttons and Alt+arrows) and removes features', async () => {
    const { user, panel } = await open();
    await user.type(feature(panel, 1).getByRole('textbox', { name: 'Feature name' }), 'One');
    await user.click(panel.getByRole('button', { name: 'Add feature' }));
    expect(feature(panel, 2).getByRole('textbox', { name: 'Feature name' })).toHaveFocus();
    await user.keyboard('Two');
    await user.keyboard('{Alt>}{ArrowUp}{/Alt}');
    expect(names(panel)).toEqual(['Two', 'One']);
    expect(feature(panel, 1).getByRole('textbox', { name: 'Feature name' })).toHaveFocus();
    await user.click(panel.getByRole('button', { name: 'Move feature 1 down' }));
    expect(names(panel)).toEqual(['One', 'Two']);
    expect(panel.getByRole('button', { name: 'Move feature 2 up' })).toHaveFocus();
    await user.click(panel.getByRole('button', { name: 'Remove feature 1' }));
    expect(names(panel)).toEqual(['Two']);
    await user.click(panel.getByRole('button', { name: 'Remove feature 1' }));
    expect(panel.getByRole('button', { name: 'Add feature' })).toHaveFocus();
  });

  it('shows validation errors and sends nothing until they are fixed', async () => {
    const { user, panel } = await open();
    await user.click(panel.getByRole('button', { name: 'Add device' }));
    const name = feature(panel, 1).getByRole('textbox', { name: 'Feature name' });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription(/starts with a letter/);
    expect(panel.getByRole('alert')).toHaveTextContent('Fix the features');
    expect(posts()).toHaveLength(0);
  });

  it('previews the Object and registers a generic device', async () => {
    const { user, panel } = await open();
    await user.type(feature(panel, 1).getByRole('textbox', { name: 'Feature name' }), 'Valve');
    await user.click(panel.getByRole('button', { name: 'Add feature' }));
    const two = feature(panel, 2);
    await user.type(two.getByRole('textbox', { name: 'Feature name' }), 'Pressure');
    await user.selectOptions(two.getByRole('combobox', { name: 'Kind' }), 'number');
    await user.selectOptions(two.getByRole('combobox', { name: 'Access' }), 'read');
    await user.type(two.getByRole('textbox', { name: 'Unit' }), 'bar');
    const preview = panel.getByText('Preview').closest('figure')!;
    expect(preview).toHaveTextContent('valve');
    expect(preview).toHaveTextContent('0 bar');
    await user.type(panel.getByRole('textbox', { name: 'Name' }), 'Boiler');
    await user.click(panel.getByRole('button', { name: 'Add device' }));
    await waitFor(() => expect(posts()).toHaveLength(1));
    expect(posts()[0]!.body).toEqual({
      name: 'Boiler',
      type: 'generic',
      connection: 'simulator',
      capabilities: [
        { name: 'valve', label: 'Valve', type: 'boolean', writable: true },
        {
          name: 'pressure',
          label: 'Pressure',
          type: 'integer',
          min: 0,
          max: 100,
          step: 1,
          unit: 'bar',
          writable: false,
        },
      ],
      initialState: { valve: false, pressure: 0 },
    });
  });
});
