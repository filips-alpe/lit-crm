import { describe, expect, it } from 'vitest';
import type { Handle, RequestEvent } from '@sveltejs/kit';
import { collectServerHandles, extensionHandles, withExtensionHandles } from './serverHooks';

type ResolveFn = Parameters<Handle>[0]['resolve'];

/** A handle that logs its name, then passes the request on. */
const passing =
  (log: string[], name: string): Handle =>
  ({ event, resolve }) => {
    log.push(name);
    return resolve(event);
  };

/**
 * Kit's `sequence` reads the per-request store that SvelteKit's server sets up; outside a real
 * request the test provides one with a pass-through tracing span. The internal entry ships no
 * types, so it is imported by a non-literal specifier and typed narrowly here.
 */
interface RequestStore {
  event: RequestEvent;
  state: { tracing: { record_span: (opts: { fn: (span: object) => unknown }) => unknown } };
}
const KIT_INTERNAL_SERVER: string = '@sveltejs/kit/internal/server';
const { with_request_store } = (await import(KIT_INTERNAL_SERVER)) as {
  with_request_store: <T>(store: RequestStore, fn: () => T) => T;
};
const testState: RequestStore['state'] = { tracing: { record_span: ({ fn }) => fn({}) } };

async function run(handle: Handle, log: string[]): Promise<Response> {
  const event = { request: new Request('http://localhost/') } as RequestEvent;
  const resolve: ResolveFn = () => {
    log.push('resolve');
    return new Response('page');
  };
  return with_request_store({ event, state: testState }, () => handle({ event, resolve }));
}

describe('collectServerHandles', () => {
  it('orders handles by extension id, whatever the glob order', async () => {
    const log: string[] = [];
    const handles = collectServerHandles({
      './zeta/hooks.server.ts': { handle: passing(log, 'zeta') },
      './alpha/hooks.server.ts': { handle: passing(log, 'alpha') },
      './mid/hooks.server.ts': { handle: passing(log, 'mid') },
    });
    await run(withExtensionHandles(handles, passing(log, 'core')), log);
    expect(log).toEqual(['alpha', 'mid', 'zeta', 'core', 'resolve']);
  });

  it('refuses a hooks.server.ts without a handle function', () => {
    expect(() => collectServerHandles({ './broken/hooks.server.ts': {} })).toThrow(
      'src/extensions/broken/hooks.server.ts must export a "handle" function',
    );
    expect(() => collectServerHandles({ './broken/hooks.server.ts': { handle: 'nope' } })).toThrow(
      /broken/,
    );
  });

  it('returns nothing when no extension ships server hooks', () => {
    expect(collectServerHandles({})).toEqual([]);
  });
});

describe('withExtensionHandles', () => {
  it('runs extension handles before core', async () => {
    const log: string[] = [];
    const res = await run(
      withExtensionHandles([passing(log, 'a'), passing(log, 'b')], passing(log, 'core')),
      log,
    );
    expect(log).toEqual(['a', 'b', 'core', 'resolve']);
    expect(await res.text()).toBe('page');
  });

  it('stops at an extension handle that answers without resolving', async () => {
    const log: string[] = [];
    const gate: Handle = () => {
      log.push('gate');
      return new Response('locked', { status: 401 });
    };
    const res = await run(
      withExtensionHandles([gate, passing(log, 'later')], passing(log, 'core')),
      log,
    );
    expect(log).toEqual(['gate']);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('locked');
  });

  it('returns core unchanged when no extension handles are installed', async () => {
    const log: string[] = [];
    const core = passing(log, 'core');
    expect(withExtensionHandles([], core)).toBe(core);
    await run(withExtensionHandles([], core), log);
    expect(log).toEqual(['core', 'resolve']);
  });
});

describe('extensionHandles', () => {
  it('is discovered from src/extensions/*/hooks.server.ts', () => {
    expect(Array.isArray(extensionHandles)).toBe(true);
    expect(extensionHandles.every((h) => typeof h === 'function')).toBe(true);
  });
});
