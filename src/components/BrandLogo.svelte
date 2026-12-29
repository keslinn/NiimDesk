<script lang="ts">
  import onLight from "$/assets/niimdesk-logo.svg?no-inline";
  import onDark from "$/assets/niimdesk-logo-on-dark.svg?no-inline";

  let { name }: { name: string } = $props();
</script>

<img class="on-light" src={onLight} alt={name} width="615" height="112" />
<img class="on-dark" src={onDark} alt={name} width="615" height="112" />

<style>
  img { display: block; width: 100%; height: auto; }

  /* The app's surfaces stay light even when the OS prefers dark mode. */
  .on-dark, :global(html[data-theme="dark"]) .on-light { display: none; }
  :global(html[data-theme="dark"]) .on-dark { display: block; }
</style>
