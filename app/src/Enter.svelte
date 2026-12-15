<script>
  import { app, ui, cloth } from './store.svelte.js'; import { passwordProblem } from 'core/account.js';
  let mode = $state('join'), handle = $state(''), pw = $state(''), code = $state(''), busy = $state(''), err = $state(''), show = $state(false), door = $state('open'), invite = $state(/^#i=([a-z0-9]{6,40})$/i.exec(location.hash)?.[1] ?? '');
  app.door().then((d) => { door = d; if (d === 'closed' && mode === 'join') mode = 'in'; }).catch(() => {}); if (invite) history.replaceState(null, '', location.pathname);
  const turn = (m) => { mode = m; err = ''; pw = ''; };
  async function go(e) { e.preventDefault(); err = ''; handle = handle.trim().replace(/^@/, '').toLowerCase();
    if (!/^[a-z0-9_]{3,24}$/.test(handle)) { err = 'Usernames are 3 to 24 letters, numbers or underscores.'; return; }
    if (mode !== 'in') { const p = passwordProblem(pw, handle); if (p) { err = p; return; } }
    busy = mode === 'join' ? 'Making your keys…' : 'Opening…'; await new Promise((r) => setTimeout(r, 40));
    try { if (mode === 'join') { const c = await app.join(handle, pw, invite); ui.code = c; } else if (mode === 'in') await app.login(handle, pw); else await app.recover(handle, code, pw); cloth.sent(innerWidth * .5); } catch (x) { err = x.message; } busy = ''; }
</script>
<main class="scroll"><div class="in">
  <h1>deadp0et</h1>
  <p class="say">{mode === 'join' ? 'Messages, photos and groups that only the people in them can read. Not even us.' : mode === 'in' ? 'Welcome back.' : 'Your recovery code opens your account and lets you choose a new password.'}</p>
  <form onsubmit={go}>
    <label>Username<input class="field" bind:value={handle} oninput={() => cloth.tick()} autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="25" required></label>
    {#if mode === 'back'}<label>Recovery code<textarea class="field code" rows="2" bind:value={code} oninput={() => cloth.tick()} autocomplete="off" spellcheck="false" autocapitalize="characters" required></textarea></label>{/if}
    <label>{mode === 'in' ? 'Password' : mode === 'back' ? 'New password' : 'Password'}<span class="pw"><input class="field" aria-label={mode === 'back' ? 'New password' : 'Password'} type={show ? 'text' : 'password'} bind:value={pw} oninput={() => cloth.tick()} autocomplete={mode === 'in' ? 'current-password' : 'new-password'} required><button type="button" class="small" onclick={() => (show = !show)}>{show ? 'Hide' : 'Show'}</button></span></label>
    {#if mode === 'join'}<p class="small dim">At least 10 characters. A few random words work well. There’s no reset email, so it matters.</p>{/if}
    {#if mode === 'join' && door === 'invite'}<label>Invite code<input class="field" bind:value={invite} autocapitalize="none" spellcheck="false" autocomplete="off" required></label>{/if}
    {#if err}<p class="bad" role="alert">{err}</p>{/if}
    <button class="go" disabled={!!busy}>{busy || (mode === 'join' ? 'Make my account' : mode === 'in' ? 'Sign in' : 'Set new password')}</button>
  </form>
  <p class="small alt">{#if mode === 'join'}Already here? <button class="link" onclick={() => turn('in')}>Sign in</button>{:else if mode === 'in'}{#if door === 'closed'}deadp0et isn’t taking new people right now.{:else}New? <button class="link" onclick={() => turn('join')}>Make an account</button>{/if}<br><button class="link" onclick={() => turn('back')}>I forgot my password</button>{:else}<button class="link" onclick={() => turn('in')}>Back to sign in</button>{/if}</p>
  <p class="small dim foot">deadp0et hasn’t been checked by outside security experts yet. Don’t bet your safety on it. <a class="link" href="/what-we-see" target="_blank">What we can and can’t see</a></p>
</div></main>
<style>
  main{height:100%;display:grid;align-items:center;padding:28px clamp(20px,7vw,110px)}
  .in{width:min(390px,100%)}h1{font-size:clamp(54px,9vw,104px);font-stretch:75%;font-weight:700;letter-spacing:-.02em;line-height:.9;margin:0 0 18px -4px}
  .say{font-size:19px;line-height:1.4;margin-bottom:26px;text-shadow:0 1px 12px #000}form{display:grid;gap:16px;background:var(--slab);border-radius:10px;padding:22px}
  .pw{position:relative;display:block}.pw button{position:absolute;right:4px;top:4px;bottom:4px;padding:0 11px;color:var(--dim)}.pw .field{padding-right:66px}.code{font-family:var(--display);letter-spacing:.06em;resize:none;text-transform:uppercase}
  .alt{margin:18px 2px;line-height:1.9;text-shadow:0 0 10px #000}.foot{margin:0 2px;color:#c3c9cd;text-shadow:0 0 8px #000}
</style>
