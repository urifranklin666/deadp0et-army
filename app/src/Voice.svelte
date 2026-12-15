<script>
  import { play, toggle, seek, faster } from './player.svelte.js'; let { f, from, mine } = $props();
  const on = $derived(play.id === f.id), d = $derived((on && play.d) || Math.min(600, Math.max(0, +f.d || 0))), t = $derived(on ? play.t : 0);
  const wave = $derived(/^[0-9a-z]{8,64}$/.test(f.wave ?? '') ? [...f.wave].map((c) => parseInt(c, 36) / 35) : Array(48).fill(.2));
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
</script>
<div class="v" class:mine><button class="pp" onclick={() => toggle(f)} aria-label={on && play.on ? 'Pause' : `Play voice message from ${from}`} aria-busy={on && play.busy}>
    {#if on && play.busy}<svg class="spin" viewBox="0 0 24 24" width="22"><path d="M12 4a8 8 0 1 1-8 8" fill="none" stroke="currentColor" stroke-width="2.6"/></svg>{:else if on && play.on}<svg viewBox="0 0 24 24" width="22" fill="currentColor"><path d="M7 5h3.600v14H7zM13.400 5H17v14h-3.600z"/></svg>{:else}<svg viewBox="0 0 24 24" width="22" fill="currentColor"><path d="M8 4.500l12 7.500-12 7.500z"/></svg>{/if}</button>
  <span class="w"><svg viewBox="0 0 {wave.length * 4} 32" preserveAspectRatio="none" aria-hidden="true">{#each wave as h, i}{@const y = Math.max(2, h * 30)}<rect x={i * 4} y={16 - y / 2} width="2.400" height={y} rx="1.200" class:past={d && i / wave.length < t / d} />{/each}</svg>
    <input type="range" min="0" max={d || 1} step="0.1" value={t} disabled={!on || play.busy} aria-label="Place in the voice message" aria-valuetext={clock(t)} oninput={(e) => seek(+e.target.value)}></span>
  <button class="r small" class:live={on} onclick={on ? faster : () => toggle(f)} aria-label={on ? `Speed ${play.rate} times` : `${Math.round(d)} seconds`}>{on ? (play.on || t ? `${play.rate}×` : clock(d)) : clock(d)}</button></div>
<style>
  .v{display:flex;align-items:center;gap:10px;width:min(290px,66vw)}.pp{width:42px;height:42px;border-radius:50%;background:var(--red);color:#0a0000;display:grid;place-items:center;flex:none}.mine .pp{background:#f3f0ef;color:#5f0709}.w{position:relative;flex:1;min-width:0;height:34px}.w svg{width:100%;height:100%;display:block}rect{fill:#7d868d}.past{fill:#ff4a3d}.mine rect{fill:#dd8e8c}.mine .past{fill:#fff}
  .w input{position:absolute;inset:-5px 0;width:100%;height:44px;margin:0;opacity:0;cursor:pointer}.w input:disabled{pointer-events:none}.w:focus-within{outline:2px solid #fff;outline-offset:3px;border-radius:4px}.r{min-width:36px;text-align:right;font-variant-numeric:tabular-nums;color:#ffffffd0;padding:8px 0}.live{font-weight:700;color:#fff}.spin{animation:s 1s linear infinite}@keyframes s{to{rotate:360deg}}
</style>
