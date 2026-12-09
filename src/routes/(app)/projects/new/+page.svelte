<script lang="ts">
  import { resolve } from '$app/paths';
  import ProjectForm from '../ProjectForm.svelte';
  import type { ActionData, PageData } from './$types';
  import * as m from '$lib/paraglide/messages.js';

  let { data, form }: { data: PageData; form?: ActionData } = $props();
</script>

<svelte:head><title>{m.north_spicy_jay_wave()}</title></svelte:head>

<div class="mx-auto w-full max-w-[560px] px-3 py-3 sm:px-4">
  <a href={resolve('/(app)/projects')} class="text-sm text-stone-600 underline"
    >{m.tasty_real_dingo_pride()}</a
  >
  <h2 class="my-3 text-lg font-semibold">{m.north_spicy_jay_wave()}</h2>
  {#if form?.error}
    <div role="alert" class="mb-3 alert alert-error">{form.error}</div>
  {/if}
  <ProjectForm
    values={form?.values ?? data.values}
    errors={form?.errors}
    users={data.users}
    canEditCreator={data.user.isAdmin}
  />
</div>
