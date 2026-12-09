<script module lang="ts">
  export type UserFormField = 'username' | 'name' | 'phone' | 'color';
  export interface UserFormValues {
    username: string;
    name: string;
    phone: string | null;
    color: string;
    isAdmin: boolean;
    status: string;
  }
</script>

<script lang="ts">
  import { enhance } from '$app/forms';
  import * as m from '$lib/paraglide/messages.js';

  type Field = UserFormField;

  let {
    action,
    key,
    id,
    values,
    errors = {},
    submitLabel,
  }: {
    /** `?/create` or `?/save`. */
    action: string;
    /** Prefix for input ids so several forms can share a page. */
    key: string;
    /** The edited user; absent on the create form, which also has no status. */
    id?: string;
    values: UserFormValues;
    errors?: Partial<Record<Field, string>>;
    submitLabel: string;
  } = $props();

  const label: Record<Field, () => string> = {
    username: m.happy_trick_dove_nudge,
    name: m.patient_left_nils_commend,
    phone: m.still_lost_raven_treasure,
    color: m.bad_true_coyote_bless,
  };
  const inputType: Record<Field, string> = {
    username: 'text',
    name: 'text',
    phone: 'tel',
    color: 'color',
  };
  const fields: Field[] = ['username', 'name', 'phone', 'color'];
  const current = $derived<Record<Field, string>>({
    username: values.username,
    name: values.name,
    phone: values.phone ?? '',
    color: values.color,
  });
</script>

<form
  method="POST"
  {action}
  use:enhance={() =>
    async ({ update }) =>
      update({ reset: !id })}
  class="flex flex-wrap items-start gap-3"
  data-testid="user-form"
>
  {#if id}<input type="hidden" name="id" value={id} />{/if}
  {#each fields as field (field)}
    {@const inputId = `${key}-${field}`}
    {@const error = errors[field]}
    <div class="flex flex-col gap-1">
      <label for={inputId} class="text-xs text-stone-600">{label[field]()}</label>
      <input
        id={inputId}
        name={field}
        type={inputType[field]}
        value={current[field]}
        required={field === 'username' || field === 'name'}
        aria-invalid={error ? 'true' : undefined}
        aria-describedby={error ? `${inputId}-error` : undefined}
        class={field === 'color'
          ? 'h-8 w-12 cursor-pointer rounded border border-base-300'
          : 'input input-sm w-40'}
      />
      {#if error}
        <span id="{inputId}-error" class="text-xs text-error">{error}</span>
      {/if}
    </div>
  {/each}
  <label class="mt-5 flex items-center gap-2 text-sm">
    <input type="checkbox" name="isAdmin" class="checkbox checkbox-sm" checked={values.isAdmin} />
    {m.dizzy_lime_vole_skip()}
  </label>
  {#if id}
    <div class="flex flex-col gap-1">
      <label for="{key}-status" class="text-xs text-stone-600"
        >{m.brave_agent_horse_achieve()}</label
      >
      <select id="{key}-status" name="status" class="select w-auto select-sm">
        <option value="ACTIVE" selected={values.status === 'ACTIVE'}
          >{m.sweet_full_fireant_fry()}</option
        >
        <option value="INACTIVE" selected={values.status === 'INACTIVE'}
          >{m.tangy_proof_bison_accept()}</option
        >
      </select>
    </div>
  {/if}
  <button type="submit" class="btn mt-5 btn-sm btn-neutral">{submitLabel}</button>
</form>
