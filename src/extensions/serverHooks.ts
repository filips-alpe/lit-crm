import type { Handle } from '@sveltejs/kit';
import { sequence } from '@sveltejs/kit/hooks';
import { extensionIdOf } from './collect';

/**
 * Every extension's server `handle`, ordered by extension id. A discovered
 * `hooks.server.ts` that does not export a `handle` function is an error, not a silent skip.
 */
export function collectServerHandles(modules: Record<string, { handle?: unknown }>): Handle[] {
  return Object.keys(modules)
    .map((path) => ({ id: extensionIdOf(path), handle: modules[path].handle }))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
    .map(({ id, handle }) => {
      if (typeof handle !== 'function') {
        throw new Error(`src/extensions/${id}/hooks.server.ts must export a "handle" function`);
      }
      return handle as Handle;
    });
}

/**
 * Run the extension handles (in the given order) before core's handle. An extension handle
 * that returns without calling `resolve` ends the request there: later extensions and core
 * never run. With no extensions, core's handle is returned as is.
 */
export function withExtensionHandles(extensionHandles: Handle[], core: Handle): Handle {
  return extensionHandles.length ? sequence(...extensionHandles, core) : core;
}

/**
 * Server handles from installed extensions. Discovered, not registered: any
 * `src/extensions/<id>/hooks.server.ts` that exports `handle` is picked up. Core's
 * `src/hooks.server.ts` stays the only SvelteKit hooks file and composes these in front of
 * its own handle. Server-only: import this from `src/hooks.server.ts` and nowhere else.
 */
export const extensionHandles: Handle[] = collectServerHandles(
  import.meta.glob<{ handle?: unknown }>('./*/hooks.server.ts', { eager: true }),
);
