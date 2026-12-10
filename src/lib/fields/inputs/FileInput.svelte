<script lang="ts">
  import type { FieldInputProps } from '../inputs';

  // A file field stores nothing on the record: its files are child records of the `file`
  // type (LIT-31). The attachments panel (a later step) renders them; here the field is a
  // marker in the layout only.
  let { field }: FieldInputProps = $props();
</script>

<div data-file-field={field.id} hidden></div>
