// Pieces used by both the web app and the overlay.

import type {QueueSummary} from '@tq/protocol';
import {LIMITS} from '@tq/protocol';
import {useState} from 'preact/hooks';
import {api} from '../lib/api';
import {createQueue, errorText, me, toast} from '../lib/store';
import {Button, Dialog, TextField} from './kit';
import {MapSelect} from './maps';
import {trainAt} from '../lib/exp_share';

/** New room: a name, an optional map, a size, a note. */
export function NewQueueDialog({
  onClose,
  onCreated,
  overlay,
}: {
  onClose: () => void;
  onCreated: (id: string) => void;
  overlay?: boolean;
  lobby?: QueueSummary[];
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [size, setSize] = useState<number | null>(6);
  const [roomMap, setRoomMap] = useState(trainAt.value);
  const defaultName = `${me.value?.profile?.ign ?? 'My'}’s room`;
  const submit = async () => {
    setBusy(true);
    const id = await createQueue(
      roomMap || null,
      null,
      note,
      true,
      true,
      false,
      false,
      {name: roomName.trim() || defaultName, size},
    );
    setBusy(false);
    if (id) onCreated(id);
  };
  return (
    <Dialog
      title="New room"
      onClose={onClose}
      onSubmit={() => void submit()}
      releaseOnClose={overlay}
      actions={
        <>
          <Button kind="text" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Open room
          </Button>
        </>
      }
    >
      <TextField
        label="Room name"
        value={roomName}
        onInput={setRoomName}
        maxLength={LIMITS.roomNameMax}
        help={`Leave empty for “${defaultName}”`}
        grabsFocus={overlay}
      />
      <div class="field">
        <label class="select-label" for="room-map">
          Map (optional)
        </label>
        <MapSelect
          id="room-map"
          value={roomMap}
          onChange={setRoomMap}
          none="No map"
        />
        <p class="small muted">
          Everyone’s report and the map rankings use the room’s map.
        </p>
      </div>
      <div class="room-ctl room-ctl--dlg">
        <span class="room-ctl__l">Room size</span>
        <span class="psize">
          <button
            class="psize__b"
            type="button"
            aria-label="Smaller room"
            disabled={size === null || size <= 2}
            onClick={() => setSize(size! - 1)}
          >
            −
          </button>
          <b aria-label={size ? `${size} people` : 'No limit'}>{size ?? '∞'}</b>
          <button
            class="psize__b"
            type="button"
            aria-label="Bigger room"
            disabled={size === null}
            onClick={() =>
              setSize(size! >= LIMITS.roomSizeMax ? null : size! + 1)
            }
          >
            +
          </button>
        </span>
        <button
          class="linkish"
          type="button"
          onClick={() => setSize(size === null ? 6 : null)}
        >
          {size === null ? 'Set a limit' : 'No limit'}
        </button>
      </div>
      <label class="radio-row is-off">
        <input type="checkbox" disabled />
        <span>
          <span style={{display: 'block'}}>
            Password <span class="soon">coming later</span>
          </span>
          <span class="small muted">
            For now anyone who sees the room can join
          </span>
        </span>
      </label>
      <TextField
        label="Note (optional)"
        value={note}
        onInput={setNote}
        maxLength={LIMITS.noteMax}
        help="e.g. chill, mages welcome"
      />
    </Dialog>
  );
}

/** Link this character to Discord: a code to type in Discord as /link code:…, so the bot knows it's you. */
export function LinkDiscord({overlay}: {overlay?: boolean}) {
  const [linkCode, setLinkCode] = useState<{
    code: string;
    expiresAt: number;
  } | null>(null);
  const account = me.value;
  if (!account?.discordBot) return null;
  if (account.linked.includes('discord') && !linkCode)
    return (
      <p class="small muted">
        Discord linked ✓ The bot DMs you when you’re called.
      </p>
    );
  const get = async () => {
    try {
      setLinkCode(
        await api<{code: string; expiresAt: number}>('/api/discord/link-code', {
          method: 'POST',
        }),
      );
    } catch (e) {
      toast(errorText(e));
    }
  };
  const command = linkCode ? `/link code:${linkCode.code}` : '';
  const copy = () =>
    void navigator.clipboard
      ?.writeText(command)
      .then(() => toast('Copied. Paste it in Discord.'));
  if (!linkCode) {
    return overlay ? (
      <button class="b b--out" type="button" onClick={() => void get()}>
        Link Discord
      </button>
    ) : (
      <Button kind="outlined" onClick={() => void get()}>
        Link Discord
      </Button>
    );
  }
  return (
    <div class="linkcode">
      <p class="small">In your Discord server, type:</p>
      <div class="linkcode__row">
        <span class="keybox mono linkcode__cmd" data-notranslate>
          {command}
        </span>
        {overlay ? (
          <button class="b b--acc" type="button" onClick={copy}>
            Copy
          </button>
        ) : (
          <Button onClick={copy}>Copy</Button>
        )}
      </div>
      <p class="small muted">
        Works for 10 minutes. After that, the bot knows this character is you
        and DMs you when you’re called.
      </p>
    </div>
  );
}
