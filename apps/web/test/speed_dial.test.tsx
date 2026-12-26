// The speedometer: the map's median and your average are marked only when known, and the
// dot takes the colour of how you compare with your average.

import {render} from 'preact';
import {describe, expect, it} from 'vitest';
import {LevelProgress, SpeedDial} from '../src/ui/exp_dial';

function draw(node: preact.ComponentChildren): HTMLElement {
  const box = document.createElement('div');
  render(node, box);
  return box;
}

describe('SpeedDial', () => {
  it('marks the map median in gold, with its value', () => {
    const box = draw(
      <SpeedDial rate={252_000} average={270_000} median={240_000} tone="down">
        252k
      </SpeedDial>,
    );
    expect(box.querySelectorAll('.speed-dial-median')).toHaveLength(1);
    expect(box.querySelector('.speed-dial-median-label')?.textContent).toBe(
      'map 240k',
    );
    expect(box.querySelectorAll('.speed-dial-average')).toHaveLength(1);
    expect(box.querySelector('.speed-dial-marker-down')).not.toBeNull();
    expect(box.querySelector('.speed-dial-value')?.textContent).toBe('252k');
  });

  it('leaves out the median when the map has none, and the dot before a reading', () => {
    const box = draw(
      <SpeedDial rate={null} average={null} median={null} tone="">
        —
      </SpeedDial>,
    );
    expect(box.querySelector('.speed-dial-median')).toBeNull();
    expect(box.querySelector('.speed-dial-median-label')).toBeNull();
    expect(box.querySelector('.speed-dial-marker')).toBeNull();
    expect(box.querySelector('.speed-dial-fill')).toBeNull();
  });
});

describe('LevelProgress', () => {
  it('paints this session in gold from where the level stood at the start', () => {
    const box = draw(
      <LevelProgress
        badge={<b>Lv 72</b>}
        percent={41.6}
        gainedPercent={3.9}
        gainedExp="+106k"
      />,
    );
    const session = box.querySelector<HTMLElement>('.level-progress-session')!;
    expect(parseFloat(session.style.left)).toBeCloseTo(37.7, 1);
    expect(parseFloat(session.style.width)).toBeCloseTo(3.9, 1);
    expect(box.querySelector('.level-progress-gained')?.textContent).toBe(
      '+3.9%',
    );
    expect(
      box.querySelector('.level-progress-gained')?.getAttribute('title'),
    ).toContain('+106k EXP');
  });

  it('starts the gold part at 0 after a level-up this session', () => {
    const box = draw(
      <LevelProgress badge={<b>Lv 73</b>} percent={2} gainedPercent={12} />,
    );
    const session = box.querySelector<HTMLElement>('.level-progress-session')!;
    expect(parseFloat(session.style.left)).toBe(0);
    expect(parseFloat(session.style.width)).toBe(2);
  });
});
