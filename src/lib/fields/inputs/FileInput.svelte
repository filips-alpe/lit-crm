<script lang="ts">
  import type { FieldInputProps } from '../inputs';
  import RecordFiles from '$lib/components/RecordFiles.svelte';
  import { getRecordOptions } from '$lib/forms/recordOptions';

  // A file field stores nothing on the record: its files are child records of the `file`
  // type (LIT-31), managed by the attachments panel through the file endpoints. The field is
  // never posted with the record form (the panel's input has no name).
  let { field, controlProps }: FieldInputProps = $props();

  const options = getRecordOptions();
  const inputId = $derived(typeof controlProps.id === 'string' ? controlProps.id : undefined);
</script>

<div data-file-field={field.id}>
  <RecordFiles recordId={options.excludeRecordId} readOnly={!!options.access?.readOnly} {inputId} />
</div>
