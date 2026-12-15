<script>
  import { ui, app, begin, cloth } from './store.svelte.js'; import Enter from './Enter.svelte'; import Rail from './Rail.svelte'; import Talk from './Talk.svelte'; import Panel from './Panel.svelte'; import Code from './Code.svelte'; import Viewer from './Viewer.svelte';
  begin(); const chat = $derived((ui.v, ui.chat ? app.chats.get(ui.chat) ?? null : null));
  $effect(() => { if (ui.signedIn === false) cloth.shine(innerWidth * .7, innerHeight * .25); });
</script>
{#if ui.blocked}<div class="mid"><h2>deadp0et is open in another tab</h2><p>Only one tab can hold your keys. Close the other one and this picks up by itself.</p></div>
{:else if ui.code}<Code />
{:else if ui.signedIn === false}<Enter />
{:else if ui.signedIn}
  <div class="frame" class:talking={chat}><div class="under" inert={!!ui.pane}><Rail />{#if chat}{#key chat.id}<Talk {chat} />{/key}{:else}<div class="empty"></div>{/if}</div>{#if ui.pane}<Panel {chat} />{/if}</div>
{/if}
{#if ui.photo}<Viewer />{/if}
{#if ui.toast}<p class="toast rise" class:wrong={ui.toast.bad} role="status">{ui.toast.text}</p>{/if}
<style>
  .frame{height:100%;display:grid;grid-template-columns:340px minmax(0,1fr)}
  .under{display:contents}
  .mid{height:100%;display:grid;place-content:center;gap:10px;padding:24px;max-width:460px;margin:auto}
  .toast{position:fixed;left:50%;translate:-50% 0;bottom:calc(92px + var(--safe-b));background:#f1f3f4;color:#111;font-weight:600;padding:11px 16px;border-radius:6px;max-width:min(460px,calc(100vw - 32px));z-index:50}.wrong{background:#ffd9d5;color:#4a0500}
  @media (max-width:800px){.frame{grid-template-columns:100%}.talking :global(.rail){display:none}.empty{display:none}}
</style>
