<script>
  import { getFile } from 'core/files.js'; import { kindOf } from 'core/fold.js'; import { call } from './api.js'; let { report, f } = $props(); let src = $state(null), clear = $state(false), err = $state(''), busy = $state(false); const kind = $derived(kindOf(f)), name = $derived({ photo: 'photo', video: 'video', voice: 'voice message' }[kind]);
  async function open() { busy = true; err = ''; try { let b = await getFile(f, () => {}, (n) => call('GET', `/reports/${report}/files/${f.id}/${n}`)); if (kind === 'voice') { const { unpack } = await import('../app/src/unpack.js'); b = (await unpack(b)).blob; } src = URL.createObjectURL(b); } catch (e) { console.warn(e); err = 'This file won’t open. The key that came with the report may be wrong.'; } busy = false; }
  $effect(() => () => src && URL.revokeObjectURL(src));
</script>
{#if err}<p class="small bad">{err}</p>{:else if !src}<button class="plain" disabled={busy} onclick={open}>{busy ? 'Opening…' : `Open the ${name}`}</button>
{:else if kind === 'voice'}<audio {src} controls></audio>{:else}<div class:clear>{#if kind === 'video'}<!-- svelte-ignore a11y_media_has_caption --><video {src} controls></video>{:else}<img {src} alt="Reported">{/if}</div><button class="plain" onclick={() => (clear = !clear)}>{clear ? 'Blur it' : 'Show it clearly'}</button>{/if}
<style>div{overflow:hidden;border-radius:8px;max-width:420px}img,video{display:block;width:100%;max-height:480px;object-fit:contain;filter:blur(26px) grayscale(1)}.clear img,.clear video{filter:none}.plain{justify-self:start}audio{width:min(420px,100%)}</style>
