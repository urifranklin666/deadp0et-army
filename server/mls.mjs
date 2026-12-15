// The server can't read a group change, but it can check its envelope: right group, right epoch, right kind of message.
// That stops a member from posting noise that the others can never get past.
import { decode, mlsMessageDecoder, wireformats, senderTypes } from 'ts-mls';
import { fail } from './db.mjs';
const hex = (u) => Buffer.from(u).toString('hex');
const read = (buf) => { try { const m = decode(mlsMessageDecoder, new Uint8Array(buf)); if (m) return m; } catch { /* below */ } throw fail(400, 'That isn’t a valid group change.'); };
export function checkInfo(buf, chat, epoch) {
  const m = read(buf), gi = m.wireformat === wireformats.mls_group_info && m.groupInfo;
  if (!gi || hex(gi.groupContext.groupId) !== chat || Number(gi.groupContext.epoch) !== epoch) throw fail(400, 'That isn’t a valid group change.');
}
export function checkEntry(buf, chat, epoch, kind, joined) {
  const m = read(buf);
  if (m.wireformat === wireformats.mls_private_message) { const p = m.privateMessage; if (hex(p.groupId) === chat && (kind === 'message' ? Number(p.epoch) <= epoch : Number(p.epoch) === epoch)) return; }
  if (kind === 'commit' && joined && m.wireformat === wireformats.mls_public_message) { const c = m.publicMessage.content; if (hex(c.groupId) === chat && Number(c.epoch) === epoch && c.sender.senderType === senderTypes.new_member_commit) return; }
  throw fail(400, 'That isn’t a valid group change.');
}
