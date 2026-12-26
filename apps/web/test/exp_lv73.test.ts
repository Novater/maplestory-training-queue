import {readFileSync, existsSync} from 'node:fs';
import {expect, it} from 'vitest';
import {addSharedGlyphs, readBar} from '../src/lib/exp_read';
const load = (n: string) => ({
  ...JSON.parse(readFileSync(`test/.screens/${n}.json`, 'utf8')),
  data: new Uint8Array(readFileSync(`test/.screens/${n}.rgba`)),
});
it.runIf(existsSync('test/.screens/rep73.json'))(
  'a reported Lv 73 (2562 wide) reads 73, even with a shared "5" that is really a 3',
  () => {
    expect(readBar(load('rep73'))!.read.lv[0]).toBe('73');
    addSharedGlyphs({
      5: [
        [
          '.#####.',
          '##...##',
          '.....##',
          '..####.',
          '.....##',
          '##...##',
          '.#####.',
        ],
      ],
    });
    expect(readBar(load('rep73'))!.read.lv[0]).toBe('73');
    expect(readBar(load('rep73s'))!.read.lv[0]).toBe('73');
  },
);
