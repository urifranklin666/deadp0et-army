<script>
  import { getFile } from 'core/files.js'; import { photos } from './photos.js'; import { hush } from './player.svelte.js'; let { f, from } = $props(); let src = $state(null), p = $state(null), err = $state(''), v = $state();
  const w = $derived(Math.min(8000, Math.max(1, f.w | 0 || 16))), h = $derived(Math.min(8000, Math.max(1, f.h | 0 || 9))), secs = $derived(Math.round(Math.min(86400, +f.d || 0)));
  const still = $derived(typeof f.th === 'string' && /^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(f.th) && f.th.length <= 20100 ? f.th : null), mb = $derived(f.size / 1048576);
  async function go() { if (p !== null) return; err = ''; p = 0; try { src = await photos(f.id, () => getFile(f, (x) => { p = x; }), 'video'); hush(); } catch (e) { err = e.status ? 'This video is gone.' : 'Couldn’t load this video. Tap to try again.'; } p = null; }
  $effect(() => { if (v) v.play().catch(() => {}); });
</script>
<div class="vid" style:aspect-ratio="{w} / {Math.min(h, w * 1.78)}" style:width="{w >= h ? 360 : 230}px">
  {#if src && !err}<!-- svelte-ignore a11y_media_has_caption --><video bind:this={v} {src} poster={still} controls playsinline onplay={hush} onerror={() => { err = 'This phone or browser can’t play this kind of video.'; }} aria-label="Video from {from}"></video>
    {:else}<button onclick={() => { src = null; go(); }} aria-label="Play video from {from}">{#if still}<img src={still} alt="">{/if}
      {#if err}<span class="err">{err}</span>{:else if p !== null}<span class="pl"><svg viewBox="0 0 44 44" width="58"><circle cx="22" cy="22" r="19" fill="#000b" stroke="#ffffff40" stroke-width="3"/><circle cx="22" cy="22" r="19" fill="none" stroke="var(--red)" stroke-width="3" pathLength="100" stroke-dasharray="{Math.max(4, p * 100)} 100" transform="rotate(-90 22 22)"/></svg></span>
      {:else}<span class="pl"><svg viewBox="0 0 44 44" width="58"><circle cx="22" cy="22" r="20" fill="#000b"/><path d="M17.500 13.500l14 8.500-14 8.500z" fill="#fff"/></svg></span>{/if}<span class="len small">{Math.floor(secs / 60)}:{String(secs % 60).padStart(2, '0')}, {mb < 1 ? 'under 1' : Math.round(mb)} MB</span></button>{/if}</div>
{#if err && src}<a class="link small" href={src} download="deadp0et-video">Save it instead</a>{/if}
<style>.vid{position:relative;max-width:100%;background:#0a0b0c;border-radius:8px;overflow:hidden}video,button,img{position:absolute;inset:0;width:100%;height:100%}video{object-fit:contain;background:#000}img{object-fit:cover}.pl{position:absolute;inset:0;display:grid;place-items:center}.len{position:absolute;left:8px;bottom:8px;background:#000b;border-radius:5px;padding:2px 8px}.err{position:absolute;inset:0;display:grid;place-items:center;text-align:center;font-size:14px;padding:14px;background:#000b}</style>
