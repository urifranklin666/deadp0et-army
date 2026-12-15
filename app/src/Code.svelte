<script>
  import { ui, app, say } from './store.svelte.js'; let ok = $state(false);
  const copy = async () => { try { await navigator.clipboard.writeText(ui.code); say('Copied. Put it somewhere safe.'); } catch { say('Couldn’t copy. Write it down instead.', true); } };
  const save = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([`deadp0et recovery code for ${app.me.handle}\n\n${ui.code}\n\nAnyone with this code and your username can get into your account.\n`])); a.download = 'deadp0et-recovery-code.txt'; a.click(); };
</script>
<main class="scroll"><div>
  <h2>{ui.renewed ? 'Your new recovery code' : 'Save this code'}</h2><p>{ui.renewed ? 'Your old code no longer works. ' : ''}It’s the only way back in if you forget your password. We can’t reset it for you, and we won’t show it again.</p>
  <p class="code">{#each ui.code.split('-') as g}<span>{g}</span>{/each}</p>
  <p class="row"><button class="plain" onclick={copy}>Copy</button><button class="plain" onclick={save}>Save as a file</button></p>
  <label class="check"><input type="checkbox" bind:checked={ok}> I’ve saved it somewhere safe</label><button class="go" disabled={!ok} onclick={() => { ui.code = null; ui.renewed = false; }}>{ui.renewed ? 'Done' : 'Start talking'}</button>
</div></main>
<style>main{height:100%;display:grid;place-items:center;padding:20px}div{width:min(460px,100%);background:var(--slab);border-radius:10px;padding:26px;display:grid;gap:18px}h2{font-size:32px}.code{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;font:600 clamp(17px,5vw,23px)/1 var(--display);letter-spacing:.05em}.code span{background:#050607;border-radius:5px;padding:13px 0;text-align:center}.row{display:flex;gap:10px}.check{display:flex;gap:10px;align-items:center;color:var(--ink);font-size:16px}input{width:20px;height:20px;accent-color:var(--red)}</style>
