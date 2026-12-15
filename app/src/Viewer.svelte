<script>import { ui } from './store.svelte.js'; const shut = () => (ui.photo = null); let b; $effect(() => b?.focus());</script>
<svelte:window onkeydown={(e) => e.key === 'Escape' && shut()} />
<div role="dialog" aria-label="Photo" aria-modal="true"><img src={ui.photo.src} alt="from {ui.photo.from}"><p><a class="plain" href={ui.photo.src} download="deadp0et-photo">Save</a><button class="plain" bind:this={b} onclick={shut}>Close</button></p></div>
<style>div{position:fixed;inset:0;background:#030303f5;z-index:40;display:grid;grid-template-rows:minmax(0,1fr) auto;padding:14px}img{width:100%;height:100%;object-fit:contain}p{display:flex;gap:10px;justify-content:center;padding:12px 0 var(--safe-b)}a{color:inherit;text-decoration:none}</style>
