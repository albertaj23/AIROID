import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { AdaptiveSlider } from '../../src/components/widgets/AdaptiveSlider';
import { sliderLook } from '../../src/components/widgets/sliderMath';
import { LIGHT_ID } from '../mocks/factories';
import { requests } from '../mocks/handlers';
import { installMockApi } from '../mocks/server';
import { connectRealtime, renderApp } from './harness';

installMockApi();

const commands = () =>
  requests.filter((r) => r.method === 'POST' && r.path.endsWith('/commands')).map((r) => r.body);

async function openSlider() {
  renderApp(`/devices/${LIGHT_ID}`);
  await connectRealtime();
  return screen.findByRole('slider', { name: 'Brightness slider' });
}

describe('value sliders (design 21.3)', () => {
  it('stays a native range input, announced with its unit, with the value painted beside it', () => {
    const { container } = render(
      <AdaptiveSlider
        capability="volume"
        valueText="30 %"
        aria-label="Volume"
        min={0}
        max={100}
        value={30}
        readOnly
      />,
    );
    const slider = screen.getByRole('slider', { name: 'Volume' });
    expect(slider.tagName).toBe('INPUT');
    expect(slider).toHaveAttribute('aria-valuetext', '30 %');
    const look = container.querySelector<HTMLElement>('.slider')!;
    expect(look).toHaveClass('slider--sky');
    expect(look.style.getPropertyValue('--p')).toBe('0.3');
    expect(container.querySelector('.slider__value')).toHaveTextContent('30 %');
    expect(container.querySelectorAll('.slider__ticks i')).toHaveLength(3);
    expect(container.querySelector('.slider__thumb .icon')).not.toBeNull();
    expect(sliderLook('speed')).toEqual({ accent: 'ember' });
  });

  it('sends nothing while moving and one command on release', async () => {
    const slider = await openSlider();
    fireEvent.change(slider, { target: { value: '30' } });
    fireEvent.change(slider, { target: { value: '65' } });
    expect(slider).toHaveAttribute('aria-valuetext', '65 %');
    expect(commands()).toHaveLength(0);
    fireEvent.pointerUp(slider);
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ capability: 'brightness', value: 65 });
  });

  it('keyboard: the value is committed when the key comes up', async () => {
    const slider = await openSlider();
    fireEvent.keyDown(slider, { key: 'ArrowRight' });
    fireEvent.change(slider, { target: { value: '41' } });
    expect(commands()).toHaveLength(0);
    fireEvent.keyUp(slider, { key: 'ArrowRight' });
    await waitFor(() => expect(commands()).toHaveLength(1));
    expect(commands()[0]).toMatchObject({ capability: 'brightness', value: 41 });
  });
});
