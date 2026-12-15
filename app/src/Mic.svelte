<script>
  // Tap to record and tap to send, or hold to talk and let go to send. Sliding left while holding throws it away.
  import { record, LONGEST } from './voice.js'; import { cloth, say } from './store.svelte.js'; import { hush } from './player.svelte.js'; let { onsend, onstate, disabled } = $props();
  let st = $state('off'), held = $state(false), bin = $state(false), secs = $state(0), bars = $state([]), rec = null, x0 = 0, t0 = 0, me = 0;
  const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
  const over = () => { st = 'off'; held = bin = false; secs = 0; bars = []; rec = null; cloth.voice(0); drop(); onstate(false); };
  async function start(hold) { if (st !== 'off' || disabled) return; hush(); const mine = ++me; st = 'wait'; held = hold; bin = false; onstate(true);
    try { const r = await record((v, s) => { secs = s; bars = [...bars.slice(-59), v]; cloth.voice(v); cloth.speak(v); }, () => { held = false; if (secs >= LONGEST) say('Five minutes is the most for one message.'); finish(); }); if (mine !== me || st !== 'wait') { r.cancel(); return; } rec = r; st = 'on'; navigator.vibrate?.(15); }
    catch (e) { if (mine === me) { say(e.message, true); over(); } } }
  async function finish() { if (st !== 'on') return; st = 'pack'; const out = await rec?.stop().catch(() => null); over(); if (out) onsend(out); else say('Hold a little longer, or tap to record hands-free.'); }
  const toss = () => { me++; rec?.cancel(); over(); };
  const move = (e) => { bin = e.clientX - x0 < -90; }, up = () => { drop(); if (st === 'off') return; if (bin) return toss(); if (st === 'wait' || Date.now() - t0 < 450) { held = false; return; } held = false; finish(); }, lost = () => { drop(); held = bin = false; };
  const drop = () => { removeEventListener('pointermove', move); removeEventListener('pointerup', up); removeEventListener('pointercancel', lost); };
  const press = (e) => { if (e.button || st !== 'off' || disabled) return; e.currentTarget.releasePointerCapture?.(e.pointerId); x0 = e.clientX; t0 = Date.now(); addEventListener('pointermove', move); addEventListener('pointerup', up); addEventListener('pointercancel', lost); start(true); };
  $effect(() => () => { me++; rec?.cancel(); drop(); cloth.voice(0); });
</script>
<svelte:window onkeydown={(e) => { if (e.key === 'Escape' && st !== 'off') toss(); }} />
<button type="button" class="mic" class:on={st !== 'off' && held} {disabled} aria-label="Record a voice message" onpointerdown={press} onclick={(e) => { if (e.detail === 0) start(false); }} oncontextmenu={(e) => e.preventDefault()}><svg viewBox="0 0 24 24" width="24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.500 11.500a6.500 6.500 0 0 0 13 0M12 18v3"/></svg></button>
{#if st !== 'off'}<div class="rec" class:bin role="group" aria-label="Recording">
  {#if held}<span class="hint">{bin ? 'Let go to throw it away' : st === 'wait' ? 'Starting…' : 'Let go to send'}</span>{:else}<button type="button" class="plain" onclick={toss}>Throw away</button>{/if}
  <span class="lv" aria-hidden="true">{#each bars.slice(-34) as b}<i style:height="{Math.max(8, b * 100)}%"></i>{/each}</span><b role="timer">{clock(secs)}</b>
  {#if !held}<button type="button" class="send" aria-label="Send voice message" disabled={st !== 'on'} onclick={finish}><svg viewBox="0 0 24 24" width="24" fill="none" stroke="currentColor" stroke-width="2.4"><path d="M12 20V5M5.500 11.500L12 5l6.500 6.500"/></svg></button>{:else}<span class="sl small dim">{bin ? '' : 'Slide left to bin'}</span><span class="gap"></span>{/if}</div>{/if}
<style>
  .mic,.send{width:44px;height:44px;border-radius:50%;display:grid;place-items:center;flex:none}.mic{background:#24282c;color:#eceff1;touch-action:none;-webkit-touch-callout:none;user-select:none;-webkit-user-select:none}.mic:hover{background:#333a40}.mic.on{position:relative;z-index:3;background:var(--red);color:#0a0000;transform:scale(1.25)}
  .rec{position:absolute;inset:0;display:flex;align-items:center;gap:12px;background:#0a0b0d;z-index:2;min-width:0;user-select:none;-webkit-user-select:none}.rec b{font:600 19px/1 var(--display);font-variant-numeric:tabular-nums}.hint{font-weight:600;white-space:nowrap}.bin .hint{color:#ff7b70}.bin .lv{opacity:.25}.lv{flex:1;min-width:0;height:34px;display:flex;align-items:center;justify-content:flex-end;gap:2px;overflow:hidden}.lv i{width:3px;flex:none;border-radius:2px;background:var(--red)}.send{background:var(--red);color:#0a0000}.gap{width:50px;flex:none}.plain{padding:9px 12px}.sl{white-space:nowrap}@media (max-width:480px){.sl{display:none}}
</style>
