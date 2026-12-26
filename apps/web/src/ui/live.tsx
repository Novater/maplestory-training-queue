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
  const el = useRef<HTMLSpanElement>(null);
  const cur = useRef<number | null>(null);
  const raf = useRef(0);
  const [dir, setDir] = useState('');
  useLayoutEffect(() => {
    const from = cur.current;
    cancelAnimationFrame(raf.current);
    const put = (x: number) => {
      cur.current = x;
      if (el.current) el.current.textContent = fmt(x);
    };
    if (from === null || from === v || still()) {
      put(v);
      return;
    }
    if (tint && Math.abs(v - from) > Math.abs(from) * 0.005)
      setDir(v > from ? 'up' : 'dn');
    const t0 = performance.now();
    const go = (t: number) => {
      const x = Math.min(1, (t - t0) / 600);
      put(from + (v - from) * (1 - (1 - x) ** 3));
      if (x < 1) raf.current = requestAnimationFrame(go);
    };
    raf.current = requestAnimationFrame(go);
  }, [v, fmt]);
  useEffect(() => {
    if (!dir) return;
    const t = setTimeout(() => setDir(''), 900);
    return () => clearTimeout(t);
  }, [dir, v]);
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  return <span ref={el} class={`roll${dir ? ` roll--${dir}` : ''}`} />;
}

/** A dot that blinks each time the overlay reads the game: proof the reader is working. */
export function Beat() {
  const n = readBeat.value;
  return (
    <i
      key={n}
      class={`beat${n ? ' beat--on' : ''}`}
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
    const was = last.current;
    last.current = g;
    if (g === undefined || was === undefined || g <= was || still()) return;
    const id = performance.now();
    setPops(p => [...p.slice(-2), {id, n: g - was}]);
    const t = setTimeout(() => setPops(p => p.filter(x => x.id !== id)), 1000);
    return () => clearTimeout(t);
  }, [g]);
  return (
    <>
      {pops.map(p => (
        <span key={p.id} class="xpop" aria-hidden="true">{`+${fmt(p.n)}`}</span>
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
    const b = box.current;
    if (!b) return;
    const kids = [...b.querySelectorAll<HTMLElement>(':scope > [data-k]')];
    const was = tops.current;
    const now = new Map<string, number>();
    // Places inside the list (so the list itself moving, when something above it grows, isn't a swap).
    const y0 = b.getBoundingClientRect().top;
    const at = (e: HTMLElement) =>
      e.getBoundingClientRect().top -
      y0 -
      (parseFloat(e.style.transform.replace(/[^\d.-]/g, '')) || 0);
    for (const e of kids) now.set(e.dataset.k!, at(e));
    if (!still())
      for (const e of kids) {
        const before = was.get(e.dataset.k!);
        const dy = before === undefined ? 0 : before - now.get(e.dataset.k!)!;
        if (!dy) continue;
        e.style.transition = 'none';
        e.style.transform = `translateY(${dy}px)`;
        requestAnimationFrame(() => {
          e.style.transition = 'transform .55s cubic-bezier(.2,.8,.2,1)';
          e.style.transform = '';
        });
      }
    tops.current = now;
  });
  return box;
}
