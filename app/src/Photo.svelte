<script>
  import { getFile } from 'core/files.js'; import { photos } from './photos.js'; import { ui } from './store.svelte.js'; let { f, from } = $props(); let src = $state(null), err = $state(''), el;
  const load = async () => { err = ''; try { src = await photos(f.id, () => getFile(f)); } catch (e) { err = e.status ? 'This photo is gone.' : 'Couldn’t load this photo.'; } };
  const w = $derived(Math.min(4000, Math.max(1, f.w | 0 || 4))), h = $derived(Math.min(4000, Math.max(1, f.h | 0 || 3)));
  const soft = $derived(typeof f.th === 'string' && f.th.startsWith('data:image/jpeg;base64,') && f.th.length < 4000 ? f.th : null);
  $effect(() => { const o = new IntersectionObserver((x) => { if (x[0].isIntersecting) { o.disconnect(); if (!(f.size > 25e6)) load(); else err = `Tap to open (${Math.round(f.size / 1e6)} MB)`; } }, { rootMargin: '600px' }); o.observe(el); return () => o.disconnect(); });
</script>
<button class="ph" bind:this={el} style:aspect-ratio="{w} / {Math.min(h, w * 1.6)}" style:width="{Math.min(340, w)}px" onclick={() => (src ? (ui.photo = { src, from }) : (err = '', load()))} aria-label="Open photo from {from}">
  {#if soft}<img class="soft" src={soft} alt="">{/if}{#if src}<img {src} alt="from {from}">{:else if err}<span>{err}</span>{/if}</button>
<style>.ph{position:relative;display:block;max-width:100%;background:#0a0b0c;overflow:hidden;border-radius:8px}img{position:absolute;inset:0;width:100%;height:100%;object-fit:cover}.soft{filter:blur(14px);scale:1.15}span{position:absolute;inset:0;display:grid;place-items:center;font-size:14px;background:#0009;padding:8px;text-align:center}</style>
