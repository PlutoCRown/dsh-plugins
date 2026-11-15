import { expect, test } from 'bun:test';
import { runInNewContext } from 'node:vm';
import { frameScript } from '../src/frame.js';

function fixture(
  form: 'keypad' | 'input' = 'keypad',
  manual = false,
  respond?: () => Promise<Response>,
) {
  let tick = () => {},
    showing = true,
    requests = 0,
    now = 0,
    sequence = 0;
  const timeouts = new Map<number, { at: number; callback: () => void }>();
  const elements: {
    attributes: Record<string, string>;
    dataset: Record<string, string>;
    style: object;
    isConnected: boolean;
    hidden: boolean;
    textContent: string;
    setAttribute(key: string, value: string): void;
    remove(): void;
  }[] = [];
  const submissions: string[] = [],
    events: string[] = [];
  class Input {
    value = '';
    dispatchEvent() {
      submissions.push(this.value);
    }
  }
  Object.defineProperty(Input.prototype, 'value', {
    set(value: string) {
      Object.defineProperty(this, 'value', { value, writable: true });
    },
  });
  const input = new Input();
  class Transfer {
    value = '';
    setData(_: string, value: string) {
      this.value = value;
    }
  }
  class RouteEvent extends Event {
    constructor(type: string, options: object) {
      super(type);
      Object.assign(this, options);
    }
  }
  class Socket extends EventTarget {
    constructor(..._args: unknown[]) {
      super();
    }
    closes = 0;
    close() {
      this.closes++;
    }
  }
  const window = Object.assign(new EventTarget(), { WebSocket: Socket });
  for (const type of ['popstate', 'hashchange'])
    window.addEventListener(type, () => events.push(type));
  const context = {
    window,
    location: new URL('http://127.0.0.1:9000/'),
    URL,
    Event,
    HTMLInputElement: Input,
    DataTransfer: Transfer,
    PopStateEvent: RouteEvent,
    HashChangeEvent: RouteEvent,
    ClipboardEvent: class {
      clipboardData: Transfer;
      constructor(_: string, options: { clipboardData: Transfer }) {
        this.clipboardData = options.clipboardData;
      }
    },
    AbortController,
    dispatchEvent: window.dispatchEvent.bind(window),
    history: {
      state: { idx: 0 },
      pushState(_state: unknown, _title: string, url: string) {
        context.location = new URL(url);
      },
    },
    document: {
      createElement() {
        const element = {
          attributes: {} as Record<string, string>,
          dataset: {} as Record<string, string>,
          style: {},
          isConnected: false,
          hidden: false,
          textContent: '',
          setAttribute(key: string, value: string) {
            this.attributes[key] = value;
          },
          remove() {
            this.isConnected = false;
          },
        };
        elements.push(element);
        return element;
      },
      head: {
        append(element: { isConnected: boolean }) {
          element.isConnected = true;
        },
      },
      body: {
        append(element: { isConnected: boolean }) {
          element.isConnected = true;
        },
      },
      querySelector(selector: string) {
        if (!showing) return null;
        return selector === 'input.pin-code-input'
          ? form === 'input'
            ? input
            : null
          : form === 'keypad'
            ? {}
            : null;
      },
      dispatchEvent(event: { clipboardData: Transfer }) {
        submissions.push(event.clipboardData.value);
      },
    },
    async fetch(path: string) {
      if (path === '/diagnostic') return Response.json({});
      requests++;
      return respond ? respond() : Response.json({ passcode: '001234' });
    },
    Date: { now: () => now },
    setTimeout(callback: () => void, delay: number) {
      const id = ++sequence;
      timeouts.set(id, { at: now + delay, callback });
      return id;
    },
    clearTimeout(id: number) {
      timeouts.delete(id);
    },
    setInterval(callback: () => void) {
      tick = callback;
      return 1;
    },
    clearInterval() {},
  };
  runInNewContext(frameScript(!manual), context);
  return {
    context,
    window: window as typeof window & {
      __dshGatewaySetHash(value: string): void;
    },
    submissions,
    events,
    notice: elements[0],
    timeouts,
    requests: () => requests,
    advance(ms: number) {
      now += ms;
      for (const [id, timer] of timeouts) {
        if (timer.at <= now) {
          timeouts.delete(id);
          timer.callback();
        }
      }
    },
    tick: () => tick(),
    show(value: boolean) {
      showing = value;
    },
    flush: () => new Promise((resolve) => setTimeout(resolve, 0)),
  };
}

for (const form of ['keypad', 'input'] as const)
  test(`${form}: automatic login is single-flight and retries only for a new login form`, async () => {
    const f = fixture(form);
    await f.flush();
    expect(f.submissions).toEqual(['001234']);
    f.tick();
    await f.flush();
    expect(f.requests()).toBe(1);
    f.show(false);
    f.tick();
    await f.flush();
    f.show(true);
    f.tick();
    await f.flush();
    expect(f.submissions).toEqual(['001234', '001234']);
  });

test('manual mode leaves the vendor form untouched', async () => {
  const f = fixture('keypad', true);
  await f.flush();
  f.tick();
  await f.flush();
  expect(f.submissions).toEqual([]);
  expect(f.requests()).toBe(0);
  expect(f.notice.hidden).toBe(true);
});

test('hash routing changes only history and not the gateway transport', async () => {
  const f = fixture();
  await f.flush();
  const socket = new f.window.WebSocket('ws://127.0.0.1:9000/centrallinkws/');
  f.window.__dshGatewaySetHash('/');
  f.window.__dshGatewaySetHash('/device');
  f.window.__dshGatewaySetHash('/device');
  expect(f.context.location.hash).toBe('#/device');
  expect(f.events).toEqual([
    'popstate',
    'hashchange',
    'popstate',
    'hashchange',
  ]);
  expect(socket.closes).toBe(0);
  f.window.dispatchEvent(new Event('pagehide'));
  expect(socket.closes).toBe(1);
});

test('automatic login reports progress before the code arrives and confirms success only after the form exits', async () => {
  let complete!: (value: Response) => void;
  const f = fixture(
    'keypad',
    false,
    () =>
      new Promise((resolve) => {
        complete = resolve;
      }),
  );
  expect(f.notice.hidden).toBe(false);
  expect(f.submissions).toEqual([]);
  f.tick();
  expect(f.requests()).toBe(1);
  complete(Response.json({ passcode: '001234' }));
  await f.flush();
  expect(f.submissions).toEqual(['001234']);
  expect(f.notice.hidden).toBe(false);
  expect(f.notice.textContent).not.toContain('001234');
  expect(f.timeouts.size).toBe(0);
  f.show(false);
  f.tick();
  await f.flush();
  expect(f.notice.hidden).toBe(false);
  expect(f.timeouts.size).toBe(1);
  f.advance(3000);
  expect(f.notice.hidden).toBe(true);
});

test('fetch failure stays actionable instead of repeatedly requesting codes', async () => {
  const f = fixture('keypad', false, async () =>
    Response.json({ error: 'Account unavailable' }, { status: 400 }),
  );
  await f.flush();
  expect(f.notice.hidden).toBe(false);
  expect(f.notice.attributes.role).toBe('alert');
  f.tick();
  await f.flush();
  expect(f.requests()).toBe(1);
  expect(f.submissions).toEqual([]);
  f.show(false);
  f.tick();
  expect(f.notice.hidden).toBe(true);
});

test('unconfirmed connection stops spinning, and later success still clears the warning', async () => {
  const f = fixture();
  await f.flush();
  f.advance(30_001);
  f.tick();
  expect(f.notice.attributes.role).toBe('alert');
  expect(f.requests()).toBe(1);
  f.show(false);
  f.tick();
  expect(f.notice.attributes.role).toBe('status');
  f.window.dispatchEvent(new Event('pagehide'));
  expect(f.notice.isConnected).toBe(false);
  expect(f.timeouts.size).toBe(0);
});

for (const when of ['fetching', 'submitted', 'connected'] as const)
  test(`transport failure while ${when} stops login until explicit reconnect`, async () => {
    let complete!: (value: Response) => void;
    const f = fixture(
      'keypad',
      false,
      () =>
        new Promise((resolve) => {
          complete = resolve;
        }),
    );
    if (when !== 'fetching') {
      complete(Response.json({ passcode: '001234' }));
      await f.flush();
    }
    const socket = new f.window.WebSocket('ws://127.0.0.1:9000/centrallinkws/');
    if (when === 'connected') {
      f.show(false);
      f.tick();
    }
    socket.dispatchEvent(new Event('close'));
    if (when === 'fetching') {
      complete(Response.json({ passcode: '001234' }));
      await f.flush();
    }
    for (const showing of [true, false, true, false, true]) {
      f.show(showing);
      f.tick();
      await f.flush();
    }
    expect(f.requests()).toBe(1);
    expect(f.submissions).toHaveLength(when === 'fetching' ? 0 : 1);
    expect(f.notice.dataset.phase).toBe('disconnected');
    expect(f.notice.attributes.role).toBe('alert');
    expect(f.notice.hidden).toBe(false);
    expect(f.timeouts.size).toBe(0);
  });

test('a replaced socket cannot cancel the current login or send stale events to the vendor', async () => {
  const f = fixture();
  await f.flush();
  const previous = new f.window.WebSocket('ws://127.0.0.1:9000/centrallinkws/');
  new f.window.WebSocket('ws://127.0.0.1:9000/centrallinkws/');
  let stale = 0;
  for (const kind of ['open', 'message', 'error', 'close']) {
    previous.addEventListener(kind, () => stale++);
    previous.dispatchEvent(new Event(kind));
  }
  expect(stale).toBe(0);
  expect(previous.closes).toBe(1);
  f.show(false);
  f.tick();
  expect(f.notice.dataset.phase).toBe('connected');
});
