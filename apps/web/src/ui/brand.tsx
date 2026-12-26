// partyquest.gg: the mushroom-house logo (used for the app and for rooms).

import {useMemo} from 'preact/hooks';

let seq = 0;

/** The mushroom house. `size` in px; it keeps its shape at any size. */
export function MushroomHouse({
  size = 16,
  title,
}: {
  size?: number;
  title?: string;
}) {
  // Each copy gets its own gradient ids: shared ids break when the first copy on the page is hidden.
  const k = useMemo(() => `mh${++seq}`, []);
  return (
    <svg
      class="mh"
      width={size}
      height={size}
      viewBox="-0.6 -0.6 34 36"
      role={title ? 'img' : undefined}
      aria-hidden={title ? undefined : true}
      aria-label={title}
    >
      <defs>
        <linearGradient id={`${k}Cap`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#ffb648" />
          <stop offset=".55" stop-color="#ff8a1c" />
          <stop offset="1" stop-color="#e2600c" />
        </linearGradient>
        <linearGradient id={`${k}Stem`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stop-color="#fffaea" />
          <stop offset=".62" stop-color="#f5e6c4" />
          <stop offset="1" stop-color="#ddc38f" />
        </linearGradient>
        <linearGradient id={`${k}Door`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="#c6843f" />
          <stop offset="1" stop-color="#8f5223" />
        </linearGradient>
      </defs>
      <ellipse
        cx="16.4"
        cy="33.6"
        rx="14.5"
        ry="1.9"
        fill="#3b2a1a"
        opacity=".22"
      />
      <path
        d="M3.6 20.5 C2.8 25.5 3.2 30.8 5.4 32.9 C8.8 34.3 24 34.3 27.4 32.9 C29.6 30.8 30 25.5 29.2 20.5 Z"
        fill={`url(#${k}Stem)`}
        stroke="#4a2a12"
        stroke-width="1.35"
        stroke-linejoin="round"
      />
      <path
        d="M25 22.5 C26.2 26 26.1 30 24.8 32.6"
        fill="none"
        stroke="#cfb07a"
        stroke-width="1.2"
        stroke-linecap="round"
        opacity=".8"
      />
      <path
        d="M7.6 33.4 V27.8 Q7.6 24.1 11 24.1 Q14.4 24.1 14.4 27.8 V33.4 Z"
        fill={`url(#${k}Door)`}
        stroke="#4a2a12"
        stroke-width="1.2"
        stroke-linejoin="round"
      />
      <path
        d="M11 24.6 V33.2"
        stroke="#5e3416"
        stroke-width=".7"
        opacity=".7"
      />
      <circle cx="12.9" cy="29.6" r=".75" fill="#ffd84a" />
      <path
        d="M2.2 19.4 C0.4 17.2 0.9 13.2 3.8 10.9 C6 9 7.4 6.6 9.6 4.8 C11.6 3 13.6 1.5 16.4 1.5 C19.2 1.5 21.2 3 23.2 4.8 C25.4 6.6 26.8 9 29 10.9 C31.9 13.2 32.4 17.2 30.6 19.4 C29.3 21 25 21.2 16.4 21.2 C7.8 21.2 3.5 21 2.2 19.4 Z"
        fill={`url(#${k}Cap)`}
        stroke="#4a2a12"
        stroke-width="1.45"
        stroke-linejoin="round"
      />
      <path
        d="M17.6 3.5 C20.4 3.8 22.5 5.3 24.4 7.4"
        fill="none"
        stroke="#fff"
        stroke-opacity=".75"
        stroke-width="1.5"
        stroke-linecap="round"
      />
      <ellipse
        cx="26"
        cy="12.8"
        rx="2.5"
        ry="1.4"
        fill="#fff"
        opacity=".35"
        transform="rotate(38 26 12.8)"
      />
      <path
        d="M3.6 19 C8 20.3 24.8 20.3 29.2 19"
        fill="none"
        stroke="#c24f08"
        stroke-width="1"
        stroke-linecap="round"
        opacity=".6"
      />
      <path
        d="M5.6 10.4 C6.8 6.4 9.4 4.5 12.6 4.8 C14.4 5 15.6 6.2 16.4 7.6"
        fill="none"
        stroke="#4a2a12"
        stroke-width="1.3"
        stroke-linecap="round"
      />
      <path
        d="M7.4 14.2 V9.1 Q7.4 6.9 9.5 6.9 Q11.6 6.9 11.6 9.1 V14.2 Z"
        fill="#ffe08a"
        stroke="#4a2a12"
        stroke-width="1.15"
        stroke-linejoin="round"
      />
      <path
        d="M9.5 7.2 V14 M7.6 10.6 H11.4"
        stroke="#8f5223"
        stroke-width=".7"
      />
    </svg>
  );
}

/** Where a room is, if its host set a map or channel (rooms don't need either). */
export const roomWhere = (s: {mapName: string; channel: number}) =>
  [s.channel ? `Ch ${s.channel}` : '', s.mapName].filter(Boolean).join(' · ');

export const APP_NAME = 'partyquest.gg';

/** The name with EXP picked out in gold. */
export const Wordmark = () => (
  <span class="wm">
    partyquest<span class="wm__tld">.gg</span>
  </span>
);
export const APP_TAGLINE = 'Hang out, train together.';
