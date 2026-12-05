import { describe, expect, it } from 'vitest';
import { splitTabs } from './tabSplit';

const tab = (id: string) => ({ id, href: `/x/${id}`, label: id });
const six = ['a', 'b', 'c', 'd', 'e', 'f'].map(tab);

describe('splitTabs: на телефоне не больше четырёх вкладок, остальное под «Ещё»', () => {
  it('до четырёх вкладок «Ещё» нет', () => {
    const { visible, overflow } = splitTabs(six.slice(0, 4), 'b');
    expect(visible.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(overflow).toEqual([]);
  });

  it('шесть вкладок: четыре видны, две уходят под «Ещё» в прежнем порядке', () => {
    const { visible, overflow } = splitTabs(six, 'a');
    expect(visible.map((x) => x.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(overflow.map((x) => x.id)).toEqual(['e', 'f']);
  });

  it('активная вкладка из «Ещё» занимает последнее видимое место, а не прячется', () => {
    const { visible, overflow } = splitTabs(six, 'f');
    expect(visible.map((x) => x.id)).toEqual(['a', 'b', 'c', 'f']);
    expect(overflow.map((x) => x.id)).toEqual(['d', 'e']);
  });
});
