<script lang="ts">
  import { resolve } from '$app/paths';
  import DotGridBackground from '$lib/components/DotGridBackground.svelte';
  import PageTitle from '$lib/components/PageTitle.svelte';
  import type { GithubFailure } from '$lib/githubLogin.server';
  import * as m from '$lib/paraglide/messages.js';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();

  const messages: Record<GithubFailure, () => string> = {
    denied: m.least_smart_orangutan_pop,
    state: m.least_smart_orangutan_pop,
    code: m.least_smart_orangutan_pop,
    exchange: m.tense_funny_moose_foster,
    profile: m.tense_funny_moose_foster,
    not_allowed: m.broad_flaky_florian_swim,
    no_user: m.any_pink_midge_blink,
  };

  const githubHref = (redirectTo: string | null) =>
    redirectTo
      ? `${resolve('/login/github')}?redirectTo=${encodeURIComponent(redirectTo)}`
      : resolve('/login/github');
</script>

<PageTitle name={m.hour_true_thrush_loop()} />

<DotGridBackground>
  {#if data.githubError}
    <div class="mx-auto w-full max-w-md px-5 pt-6">
      <div role="alert" class="alert alert-soft alert-error">
        <span>{messages[data.githubError]()}</span>
      </div>
    </div>
  {/if}

  <h1 class="px-5 pt-10 text-center text-3xl font-semibold tracking-tight sm:pt-14 sm:text-4xl">
    LIT CRM
  </h1>

  <div class="flex flex-1 items-center justify-center px-5 py-12">
    <!-- A plain link, so it works before hydration: /login/github starts the OAuth flow. -->
    <!-- eslint-disable-next-line svelte/no-navigation-without-resolve -- resolved in githubHref -->
    <a href={githubHref(data.redirectTo)} data-sveltekit-reload class="btn btn-lg btn-neutral">
      <svg viewBox="0 0 16 16" class="size-5" fill="currentColor" aria-hidden="true">
        <path
          d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z"
        />
      </svg>
      {m.noble_clear_vulture_belong()}
    </a>
  </div>
</DotGridBackground>
