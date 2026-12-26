import {afterEach, expect, it} from 'vitest';
import {
  backToAuto,
  detectedMap,
  mapManual,
  mapSeen,
  pickedByHand,
  seeMap,
  startMapWatch,
  stopMapWatch,
} from '../src/lib/map_detect';

afterEach(() => stopMapWatch());
const start = () => {
  const got: Array<string | null> = [];
  startMapWatch(
    () => null,
    () => false,
    id => got.push(id),
  );
  return got;
};

it('takes the first map at once, and a new one once two reads in a row agree', () => {
  const got = start();
  seeMap({st: 'map', id: 'perilous-descent-iii'}, 0);
  expect(got).toEqual(['perilous-descent-iii']);
  seeMap({st: 'map', id: 'perilous-descent-ii'}, 1_000); // one misread
  seeMap({st: 'map', id: 'perilous-descent-iii'}, 2_000);
  expect(detectedMap()).toBe('perilous-descent-iii');
  expect(got.length).toBe(1);
  seeMap({st: 'map', id: 'perilous-descent-ii'}, 10_000);
  seeMap({st: 'map', id: 'perilous-descent-ii'}, 10_300); // too close together to count as two looks
  expect(got.length).toBe(1);
  seeMap({st: 'map', id: 'perilous-descent-ii'}, 11_000);
  expect(got).toEqual(['perilous-descent-iii', 'perilous-descent-ii']);
});

it('says town is not a training map, and keeps the map while the minimap is hidden', () => {
  const got = start();
  seeMap({st: 'map', id: 'perilous-descent-iii'}, 0);
  seeMap({st: 'hidden', why: 'closed'}, 4_000);
  expect(mapSeen.value.st).toBe('hidden');
  expect(detectedMap()).toBe('perilous-descent-iii');
  seeMap({st: 'town', name: 'Henesys Market'}, 8_000);
  seeMap({st: 'town', name: 'Henesys Market'}, 9_000);
  expect(got.at(-1)).toBe('');
  expect(detectedMap()).toBe('');
});

it('stops when you pick by hand, and starts again when you move to another map', () => {
  const got = start();
  seeMap({st: 'map', id: 'perilous-descent-iii'}, 0);
  pickedByHand();
  expect(mapManual.value).toBe(true);
  expect(detectedMap()).toBe(null);
  seeMap({st: 'map', id: 'perilous-descent-iii'}, 5_000);
  expect(got.length).toBe(1);
  seeMap({st: 'map', id: 'perilous-descent-ii'}, 10_000);
  seeMap({st: 'map', id: 'perilous-descent-ii'}, 11_000);
  expect(mapManual.value).toBe(false);
  expect(got.at(-1)).toBe('perilous-descent-ii');
  pickedByHand();
  backToAuto();
  expect(detectedMap()).toBe('perilous-descent-ii');
});

it('asks which one when two maps share a name', () => {
  start();
  seeMap({st: 'unsure', ids: ['a', 'b'], name: 'Mushroom Garden'}, 0);
  expect(mapSeen.value.st).toBe('unsure');
  expect(detectedMap()).toBe(null);
});
