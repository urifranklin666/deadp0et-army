<script>
  import { app, ui, when, preview, lastAt } from './store.svelte.js'; import Face from './Face.svelte';
  const chats = $derived((ui.v, [...app.chats.values()].filter((c) => c.ready || c.events.length || c.creating).sort((a, b) => lastAt(b).localeCompare(lastAt(a)))
    .map((c) => ({ id: c.id, many: c.kind === 'group', title: app.title(c), pic: app.picture(c), n: app.unread(c), text: preview(c), at: c.view.list.length ? when(lastAt(c)) : '' }))));
  const asking = $derived((ui.v, app.people.asking.length));
</script>
<nav class="rail">
  <header><h1>deadp0et</h1><button class="me" onclick={() => (ui.pane = 'me')} aria-label="You and your settings"><Face name={app.me?.handle} size={36} /></button></header>
  {#if !ui.online}<p class="off small" role="status">Offline. Messages wait here until you’re back.</p>{/if}
  {#if asking}<button class="ask" onclick={() => (ui.pane = 'people')}>{asking === 1 ? `${app.people.asking[0].handle} wants to talk to you` : `${asking} people want to talk to you`}</button>{/if}
  <ul class="scroll">
    {#each chats as c (c.id)}
      <li><button class="chat" class:on={ui.chat === c.id} onclick={() => { ui.chat = c.id; ui.pane = null; }}>
        <Face name={c.title} pic={c.pic} many={c.many} /><span class="t"><b>{c.title}</b><span class="p" class:new={c.n}>{c.text}</span></span><span class="r"><time class="small dim">{c.at}</time>{#if c.n}<i aria-label="{c.n} new">{c.n > 99 ? '99+' : c.n}</i>{/if}</span></button></li>
    {:else}<li class="none"><p>Nobody here yet. Add someone by their username, and once they accept you can talk.</p></li>{/each}
  </ul>
  <footer><button class="plain" onclick={() => (ui.pane = 'people')}>People</button><button class="go" onclick={() => (ui.pane = 'new')}>New chat</button></footer>
</nav>
<style>
  .rail{height:100dvh;display:flex;flex-direction:column;background:rgba(10,11,13,.93);border-right:1px solid #1d2124;min-width:0}
  header{display:flex;align-items:center;justify-content:space-between;padding:18px 18px 14px}h1{font-size:30px;font-stretch:76%;font-weight:700}.me{border-radius:50%}
  ul{list-style:none;padding:4px 8px;flex:1}.chat{width:100%;display:flex;gap:12px;align-items:center;padding:10px;border-radius:8px}.chat:hover{background:#15181b}.chat.on{background:#1e2226}
  .t{flex:1;min-width:0;display:grid}.t b{font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.p{color:var(--dim);font-size:15px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.p.new{color:var(--ink);font-weight:550}
  .r{display:grid;justify-items:end;gap:4px;align-self:start;padding-top:2px}.r time{font-size:13px}.r i{font:700 13px/20px var(--display);background:var(--red);color:#0a0000;min-width:20px;text-align:center;border-radius:10px;padding:0 6px}
  .none{padding:14px 10px;color:var(--dim)}.off{margin:0 18px 10px;color:#ffb4ac}.ask{margin:0 12px 8px;background:var(--resin);padding:12px 14px;border-radius:8px;font-weight:600}.ask:hover{background:var(--resin2)}
  footer{display:flex;gap:10px;padding:12px 14px calc(14px + var(--safe-b))}footer .go{flex:1}
</style>
