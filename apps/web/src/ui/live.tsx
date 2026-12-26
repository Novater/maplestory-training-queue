// Small bits of motion that make the overlay feel alive: numbers that roll to their new value,
// a heartbeat each time the game is read, +EXP pop-ups, and rows that slide when they swap.
// All of it is off for people who ask their system for less motion.
import {useEffect, useLayoutEffect, useRef, useState} from 'preact/hooks';
import {readBeat} from '../lib/exp_share';

export const still = () =>
  typeof matchMedia === 'function' &&
  matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * A number that counts to each new value instead of jumping. With `tint`, it flashes green or
 * red for a moment when it moves. The text is written straight into the element, so the counting
 * doesn't re-render anything.
 */
export function Roll({
  v,
  fmt,
  tint,
}: {
  v: number;
  fmt: (n: number) => string;
  tint?: boolean;
}) {
  const element = useRef<HTMLSpanElement>(null);
  const current = useRef<number | null>(null);
  const frameRequest = useRef(0);
  const [dir, setDir] = useState('');
  useLayoutEffect(() => {
    const from = current.current;
    cancelAnimationFrame(frameRequest.current);
    const show = (x: number) => {
      current.current = x;
      if (element.current) element.current.textContent = fmt(x);
    };
    if (from === null || from === v || still()) {
      show(v);
      return;
    }
    if (tint && Math.abs(v - from) > Math.abs(from) * 0.005)
      setDir(v > from ? 'up' : 'down');
    const startedAt = performance.now();
    const step = (t: number) => {
      const x = Math.min(1, (t - startedAt) / 600);
      show(from + (v - from) * (1 - (1 - x) ** 3));
      if (x < 1) frameRequest.current = requestAnimationFrame(step);
    };
    frameRequest.current = requestAnimationFrame(step);
  }, [v, fmt]);
  useEffect(() => {
    if (!dir) return;
    const t = setTimeout(() => setDir(''), 900);
    return () => clearTimeout(t);
  }, [dir, v]);
  useEffect(() => () => cancelAnimationFrame(frameRequest.current), []);
  return <span ref={element} class={`roll${dir ? ` roll-${dir}` : ''}`} />;
}

/** A dot that blinks each time the overlay reads the game: proof the reader is working. */
export function Beat() {
  const n = readBeat.value;
  return (
    <i
      key={n}
      class={`beat${n ? ' is-active' : ''}`}
      title="Blinks each time your EXP is read"
      aria-hidden="true"
    />
  );
}

/** "+412" floating up from a number each time it goes up. */
export function Gains({
  g,
  fmt,
}: {
  g: number | undefined;
  fmt: (n: number) => string;
}) {
  const last = useRef(g);
  const [pops, setPops] = useState<Array<{id: number; n: number}>>([]);
  useEffect(() => {
    const previous = last.current;
    last.current = g;
    if (g === undefined || previous === undefined || g <= previous || still())
      return;
    const id = performance.now();
    setPops(p => [...p.slice(-2), {id, n: g - previous}]);
    const t = setTimeout(() => setPops(p => p.filter(x => x.id !== id)), 1000);
    return () => clearTimeout(t);
  }, [g]);
  return (
    <>
      {pops.map(p => (
        <span
          key={p.id}
          class="exp-popup"
          aria-hidden="true"
        >{`+${fmt(p.n)}`}</span>
      ))}
    </>
  );
}

/**
 * Slide a list's children to their new places when the order changes (like a damage meter).
 * Children need a `data-k` with a stable key. Call it in the list's component and put the ref
 * on the element that holds them.
 */
export function useSlide<T extends HTMLElement>() {
  const box = useRef<T>(null);
  const tops = useRef(new Map<string, number>());
  useLayoutEffect(() => {
    const element = box.current;
    if (!element) return;
    const kids = [
      ...element.querySelectorAll<HTMLElement>(':scope > [data-k]'),
    ];
    const previousTops = tops.current;
    const now = new Map<string, number>();
    // Places inside the list (so the list itself moving, when something above it grows, isn't a swap).
    const y0 = element.getBoundingClientRect().top;
    const topOf = (e: HTMLElement) =>
      e.getBoundingClientRect().top -
      y0 -
      (parseFloat(e.style.transform.replace(/[^\d.-]/g, '')) || 0);
    for (const child of kids) now.set(child.dataset.k!, topOf(child));
    if (!still())
      for (const child of kids) {
        const before = previousTops.get(child.dataset.k!);
        const dy =
          before === undefined ? 0 : before - now.get(child.dataset.k!)!;
        if (!dy) continue;
        child.style.transition = 'none';
        child.style.transform = `translateY(${dy}px)`;
        requestAnimationFrame(() => {
          child.style.transition = 'transform .55s cubic-bezier(.2,.8,.2,1)';
          child.style.transform = '';
        });
      }
    tops.current = now;
  });
  return box;
}
