<script lang="ts">
  import type { ActionData, PageData } from './$types';
  import * as m from '$lib/paraglide/messages.js';
  import UserForm, { type UserFormField, type UserFormValues } from './UserForm.svelte';

  let { data, form }: { data: PageData; form: ActionData } = $props();

  const blank: UserFormValues = {
    username: '',
    name: '',
    phone: '',
    color: '#3b82f6',
    isAdmin: false,
    status: 'ACTIVE',
  };

  /** The refused form's values and field errors belong to the form it came from. */
  const mine = (id: string) => (form && form.id === id ? form : null);
  const valuesFor = (id: string, fallback: UserFormValues): UserFormValues => {
    const f = mine(id);
    return f && 'values' in f && f.values ? f.values : fallback;
  };
  const errorsFor = (id: string): Partial<Record<UserFormField, string>> => {
    const f = mine(id);
    return f && 'errors' in f && f.errors ? f.errors : {};
  };
</script>

{#if form?.error}
  <p role="alert" class="mb-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{form.error}</p>
{:else if form?.ok}
  <p role="status" class="mb-3 rounded bg-green-50 px-3 py-2 text-sm text-green-800">
    {form.created ? m.warm_real_rooster_flop() : m.still_stale_puma_type()}
  </p>
{/if}

<section class="mb-6" aria-labelledby="new-user-heading">
  <h2 id="new-user-heading" class="mb-2 text-sm font-medium">
    {m.noisy_maroon_alligator_commend()}
  </h2>
  <UserForm
    action="?/create"
    key="new"
    values={valuesFor('new', blank)}
    errors={errorsFor('new')}
    submitLabel={m.salty_bald_mantis_treasure()}
  />
</section>

<div class="overflow-x-auto">
  <table class="table" id="AdminUsers">
    <thead>
      <tr>
        <th>{m.brief_simple_wren_fulfill()}</th>
        <th>{m.dizzy_lime_vole_skip()} / {m.brave_agent_horse_achieve()}</th>
      </tr>
    </thead>
    <tbody>
      {#each data.users as user (user.id)}
        <tr data-username={user.username} data-status={user.status}>
          <td>
            <div class="flex items-center gap-2">
              <span
                class="inline-block size-3 rounded-full"
                style="background-color: {user.color}"
                aria-hidden="true"
              ></span>
              <span class="font-medium">{user.name}</span>
            </div>
            <div class="text-xs text-stone-500">{user.username}</div>
            {#if user.status === 'INACTIVE'}
              <div class="text-xs text-stone-500">{m.tangy_proof_bison_accept()}</div>
            {/if}
          </td>
          <td>
            <UserForm
              action="?/save"
              key={user.id}
              id={user.id}
              values={valuesFor(user.id, user)}
              errors={errorsFor(user.id)}
              submitLabel={m.lime_gross_mole_radiate()}
            />
          </td>
        </tr>
      {/each}
    </tbody>
  </table>
</div>
