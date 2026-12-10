<script lang="ts">
  import { resolve } from '$app/paths';

  // A record's primary image (LIT-33) as a small thumbnail. Decorative: the record's own title
  // names it, and the image itself opens from the record's attachments.
  let { fileId, class: cls = 'size-10' }: { fileId: string; class?: string } = $props();
</script>

<img
  src={resolve('/(app)/files/[id]/thumb', { id: fileId })}
  alt=""
  class={['shrink-0 rounded object-cover', cls]}
  loading="lazy"
  data-primary-thumb={fileId}
/>
