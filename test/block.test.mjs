import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { boot, halt, person, befriend, shared, until } from './world.mjs';
let a, b; before(async () => { await boot(); a = await person('ann'); b = await person('bob'); await befriend(a, b); }); after(async () => { a.stop(); b.stop(); await halt(); });
test('after a block is lifted, asking again reconnects two people who still want each other', async () => {
  const c = await a.openDirect('bob'), d = await shared(b, c); await a.person('bob', 'block'); await a.person('bob', 'unblock'); await a.ask('bob'); await b.refreshPeople();
  await c.send({ t: 'm', b: 'back again' }); await until(() => d.view.list.some((m) => m.text === 'back again'), 'bob gets it'); assert.ok(a.people.friends.some((p) => p.handle === 'bob'));
});
