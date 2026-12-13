<script lang="ts">
  import { extensionShell } from '$extensions/shell';
  import type { PageData } from './$types';
  import GithubLogin from './GithubLogin.svelte';
  import LoginPicker from './LoginPicker.svelte';

  let { data }: { data: PageData } = $props();

  // An extension's shell may replace the user picker.
  const Login = extensionShell.Login;
</script>

<!-- With GitHub login on, only the GitHub button is offered (an extension's picker would be refused). -->
{#if data.githubLogin}
  <GithubLogin {data} />
{:else if Login}
  <Login {data} />
{:else}
  <LoginPicker {data} />
{/if}
