// First-time guide: a few short steps after profile setup, so a new player knows how
// queues work, turns on alerts and finds the overlay before joining their first line.

import { signal } from '@preact/signals';
import { useState } from 'preact/hooks';
import { chime } from '../lib/platform';
import { me } from '../lib/store';
import { Button, Icon } from '../ui/kit';
import { openOverlayWindow, overlaySupported } from '../lib/overlayWindow';

const key = (userId: string) => `tq.guide.${userId}`;

/** Whether this player should see the guide now. */
export const guideOpen = signal(false);

export function initGuide(userId: string) {
  try { guideOpen.value = localStorage.getItem(key(userId)) !== 'done'; } catch { guideOpen.value = false; }
}

export function finishGuide() {
  const m = me.value;
  if (m) try { localStorage.setItem(key(m.userId), 'done'); } catch { /* private mode */ }
  guideOpen.value = false;
}

export function showGuideAgain() {
  guideOpen.value = true;
}

const notifState = () => (typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);

export function Guide() {
  const [step, setStep] = useState(0);
  const [perm, setPerm] = useState(notifState());
  const ign = me.value?.profile?.ign ?? '';
  const steps = [
    {
      icon: 'check',
      title: `Welcome, ${ign}!`,
      body: (
        <>
          <p>Here’s how a training queue works:</p>
          <ol class="guide__list">
            <li>A <b>leader</b> holds a training spot and opens a queue for that map and channel.</li>
            <li>You <b>join the line</b>. You see your place, like <b>#3</b>, and it updates live.</li>
            <li>When a spot opens, the leader <b>calls you</b>. You get an alert and about <b>3 minutes</b> to get there.</li>
            <li>Tap <b>On my way</b>, change to that channel, and the leader invites you in game.</li>
          </ol>
          <p style={{ marginTop: '8px' }}>You do all of this from the <b>overlay</b>, a small window on top of the game.</p>
        </>
      ),
    },
    {
      icon: 'expand',
      title: 'Play from the overlay',
      body: (
        <>
          <p>The overlay is a small window that stays <b>on top of the game</b>. From it you can join a queue, see your place, get called and tap <b>On my way</b>, without leaving the game.</p>
          {overlaySupported() ? (
            <div class="btn-row" style={{ marginTop: '16px' }}><Button you icon="expand" onClick={() => void openOverlayWindow()}>Open the overlay</Button></div>
          ) : (
            <p class="small muted" style={{ marginTop: '8px' }}>On your gaming PC, open this site in <b>Chrome or Edge</b>. Then use the <b>Open overlay</b> button at the top.</p>
          )}
          <p class="small muted" style={{ marginTop: '12px' }}>Play the game in <b>windowed or borderless</b> mode: nothing can show on top of exclusive fullscreen. The overlay never reads or touches the game.</p>
        </>
      ),
    },
    {
      icon: 'bell',
      title: 'Turn on alerts',
      body: (
        <>
          <p>So you don’t miss your turn while you’re training somewhere else, the app plays a sound and shows a notification when you’re called or a spot needs filling.</p>
          <div class="btn-row" style={{ marginTop: '16px' }}>
            {perm === 'granted' ? (
              <Button kind="outlined" disabled>Notifications on ✓</Button>
            ) : perm === 'denied' ? (
              <p class="small muted">Notifications are blocked for this site. You can allow them from the lock icon in the address bar.</p>
            ) : perm === 'unsupported' ? (
              <p class="small muted">This browser doesn’t support notifications; you’ll still hear the sound.</p>
            ) : (
              <Button you onClick={() => void Notification.requestPermission().then(() => setPerm(notifState()))}>Allow notifications</Button>
            )}
            <Button kind="outlined" onClick={() => chime()}>Play test sound</Button>
          </div>
        </>
      ),
    },
    {
      icon: 'arrow',
      title: 'Join or subscribe',
      body: (
        <>
          <ul class="guide__list">
            <li><b>Join</b> puts you in a queue’s line, from the overlay or the list here. You can be in one queue at a time.</li>
            <li>The <b>bell</b> subscribes you without joining: you get a ping when the leader needs someone to fill a spot, and the first to accept gets it.</li>
            <li>Holding a spot yourself? <b>New queue</b> opens one; the map’s party spots are set up for you.</li>
          </ul>
          <p class="small muted" style={{ marginTop: '8px' }}>Your invite link is also your sign-in link. Keep it private, and use it to sign in on another device.</p>
        </>
      ),
    },
  ];
  const s = steps[step];
  const last = step === steps.length - 1;
  return (
    <div class="signin guide" role="dialog" aria-label="Getting started">
      <div class="card card__pad stack">
        <div class="row">
          <span class="small muted grow">Getting started · {step + 1} of {steps.length}</span>
          <Button kind="text" onClick={finishGuide}>Skip</Button>
        </div>
        <div class="guide__icon"><Icon name={s.icon} /></div>
        <h1 class="card__title">{s.title}</h1>
        <div class="guide__body">{s.body}</div>
        <div class="guide__dots" aria-hidden="true">{steps.map((_, i) => <span class={i === step ? 'on' : ''} />)}</div>
        <div class="row">
          {step > 0 && <Button kind="text" onClick={() => setStep(step - 1)}>Back</Button>}
          <span class="grow" />
          <Button onClick={() => (last ? finishGuide() : setStep(step + 1))}>{last ? 'Go to the lobby' : 'Next'}</Button>
        </div>
      </div>
    </div>
  );
}
