// A WebSocket that reconnects quickly (the reconnect budget is 2 s), sends a heartbeat
// every 30 s, and reports whether its data may be out of date.
import {checkVersion} from './version';

import {signal, type Signal} from '@preact/signals';
import {socketUrl} from './api';

export type ConnState = 'connecting' | 'open' | 'down';

export class Live<In> {
  state: Signal<ConnState> = signal('connecting');
  /** Time the socket last went down, for the "may be out of date" notice after 10 s. */
  downSince: Signal<number | null> = signal(null);
  private ws: WebSocket | null = null;
  private stopped = false;
  private retry = 0;
  private beat: number | null = null;
  private timer: number | null = null;

  constructor(
    private path: string,
    private onMessage: (m: In) => void,
    private onOpen: () => void = () => {},
  ) {
    void this.open();
  }

  private async open() {
    if (this.stopped) return;
    this.state.value = 'connecting';
    let url: string;
    try {
      url = await socketUrl(this.path);
    } catch {
      return this.schedule();
    }
    if (this.stopped) return;
    const ws = new WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      this.retry = 0;
      this.state.value = 'open';
      this.downSince.value = null;
      this.onOpen();
      // A deploy restarts the server, so connections reopen: a good moment to look for a new version.
      void checkVersion(true);
      this.beat = window.setInterval(() => this.send({t: 'ping'}), 30_000);
    };
    ws.onmessage = event => {
      try {
        this.onMessage(JSON.parse(event.data as string) as In);
      } catch (e) {
        console.error(e);
      }
    };
    ws.onclose = () => {
      if (this.beat !== null) window.clearInterval(this.beat);
      this.beat = null;
      if (this.ws !== ws) return;
      this.ws = null;
      this.state.value = 'down';
      this.downSince.value ??= Date.now();
      this.schedule();
    };
  }

  private schedule() {
    if (this.stopped) return;
    // 150 ms, 300 ms, 600 ms, then every 1.5 s.
    const delay = Math.min(1500, 150 * 2 ** this.retry++);
    this.timer = window.setTimeout(() => void this.open(), delay);
  }

  send(m: unknown) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(m));
      return true;
    }
    return false;
  }

  /** Reconnect now, e.g. when the network comes back or the window is shown. */
  kick() {
    if (this.state.value === 'down') {
      if (this.timer !== null) window.clearTimeout(this.timer);
      this.retry = 0;
      void this.open();
    }
  }

  close() {
    this.stopped = true;
    if (this.timer !== null) window.clearTimeout(this.timer);
    if (this.beat !== null) window.clearInterval(this.beat);
    this.ws?.close();
    this.ws = null;
  }
}
