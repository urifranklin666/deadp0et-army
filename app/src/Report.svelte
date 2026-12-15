<script>
  import { untrack } from 'svelte'; import { app, ui, say, when } from './store.svelte.js'; import { what } from 'core/fold.js';
  let { chat } = $props(); const who = untrack(() => ui.report.who); let picked = $state(untrack(() => (ui.report.seq ? [ui.report.seq] : []))), why = $state(''), note = $state(''), block = $state(true), busy = $state(false), err = $state('');
  const said = $derived((ui.v, chat ? chat.view.list.filter((m) => m.from === who && !m.sys && !m.deleted && !m.pending).slice(-60).reverse() : [])), also = $derived(chat?.kind === 'group');
  const REASONS = [['child', 'Sexual content involving a child'], ['threat', 'Threats or violence'], ['sexual', 'Sexual content I didn’t ask for'], ['harass', 'Harassment'], ['spam', 'Spam or a scam'], ['other', 'Something else']];
  async function go(e) { e.preventDefault(); err = ''; if (!why) { err = 'Choose what’s wrong first.'; return; } busy = true; try { await app.report(chat, who, why, note.trim(), said.filter((m) => picked.includes(m.seq)).reverse()); if (block) await app.person(who, 'block').catch(() => {}); ui.pane = null; say(block ? `Report sent, and ${who} is blocked` : 'Report sent. Thank you.'); } catch (x) { err = x.message; } busy = false; }
</script>
<form onsubmit={go}>
  <fieldset><legend>What’s wrong?</legend>{#each REASONS as [k, t]}<label class="pick"><input type="radio" name="why" value={k} bind:group={why}>{t}</label>{/each}</fieldset>
  {#if said.length}<fieldset><legend>Which messages should we see?</legend><p class="small dim">We can’t read anything here, so we only see what you tick. Those messages, with their photos, videos and voice, will be opened by the person who runs deadp0et.</p>
    <ul class="scroll">{#each said as m (m.seq)}<li><label class="pick"><input type="checkbox" checked={picked.includes(m.seq)} onchange={(e) => { picked = e.target.checked ? [...picked, m.seq] : picked.filter((s) => s !== m.seq); }}><span class="t">{m.text || what(m.files)}</span><span class="small dim">{when(m.at)}</span></label></li>{/each}</ul></fieldset>{/if}
  <label>Anything we should know?<textarea class="field" rows="3" maxlength="2000" bind:value={note}></textarea></label>
  <label class="pick"><input type="checkbox" bind:checked={block}>Block {who} too</label>
  <p class="small dim">{who} isn’t told. If someone is in danger right now, contact the police, not us.</p>
  {#if err}<p class="bad" role="alert">{err}</p>{/if}<button class="go" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</button>
</form>
<style>form{display:grid;gap:18px}fieldset{border:0;padding:0;min-width:0;display:grid;gap:4px}legend{font:600 18px/1.2 var(--display);font-stretch:88%;margin-bottom:6px;padding:0}.pick{display:flex;align-items:center;gap:12px;padding:7px 2px;color:var(--ink);font-size:16px;cursor:pointer}.pick input{width:20px;height:20px;accent-color:var(--red);flex:none}ul{list-style:none;padding:0;max-height:270px;margin-top:6px}.t{flex:1;min-width:0;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;line-clamp:2;-webkit-box-orient:vertical;overflow-wrap:anywhere}textarea{resize:vertical;font-size:16px;color:var(--ink)}</style>
