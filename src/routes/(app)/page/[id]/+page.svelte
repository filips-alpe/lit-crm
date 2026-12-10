<script lang="ts">
  import BestPage from '$lib/components/bestPage/BestPage.svelte';
  import RecordHistory from '$lib/components/RecordHistory.svelte';
  import { resolve } from '$app/paths';
  import type { PageData } from './$types';
  import * as m from '$lib/paraglide/messages.js';

  let { data }: { data: PageData } = $props();
</script>

<svelte:head>
  <title>{data.page.record.title ?? m.large_brief_cobra_laugh()}</title>
</svelte:head>

<div class="mx-auto w-full max-w-4xl px-4 py-4 sm:px-6">
  {#key data.page.record.id}
    {#if data.primaryImageId}
      <img
        src={resolve('/(app)/files/[id]', { id: data.primaryImageId }) + '?inline=1'}
        alt={m.brief_house_pig_twirl({ name: data.page.record.title ?? '' })}
        class="mb-4 max-h-80 rounded object-contain"
        data-primary-image={data.primaryImageId}
      />
    {/if}
    <BestPage page={data.page} />
    <RecordHistory recordId={data.page.record.id} history={data.history} layout={data.layout} />
  {/key}
</div>
