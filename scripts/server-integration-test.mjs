import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { WebSocket } from 'ws';

const port = 20000 + Math.floor(Math.random() * 20000);
const env = { ...process.env, PORT: String(port) };
delete env.AMONG_V_TEST_MODE;
const server = spawn(process.execPath, ['server/index.mjs'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
const clients = [];
function timeout(ms) { return new Promise((_, reject) => setTimeout(() => reject(new Error('Server integration test timed out')), ms).unref()); }
function nextMessage(socket, predicate, ms = 10000) {
  return Promise.race([new Promise((resolve, reject) => {
    const onMessage = (data) => { const msg = JSON.parse(String(data)); if (predicate(msg)) { cleanup(); resolve(msg); } };
    const onClose = () => { cleanup(); reject(new Error('Socket closed before expected message')); };
    const cleanup = () => { socket.off('message', onMessage); socket.off('close', onClose); };
    socket.on('message', onMessage); socket.on('close', onClose);
  }), timeout(ms)]);
}
try {
  await Promise.race([once(server.stdout, 'data'), timeout(10000)]);
  let host = new WebSocket(`ws://127.0.0.1:${port}`); clients.push(host); await once(host, 'open');
  let response = nextMessage(host, m => m.type === 'joined');
  host.send(JSON.stringify({ type: 'create_room', name: 'Host', suitIndex: 0 }));
  const joined = await response;
  let guest = new WebSocket(`ws://127.0.0.1:${port}`); clients.push(guest); await once(guest, 'open');
  response = nextMessage(guest, m => m.type === 'joined');
  guest.send(JSON.stringify({ type: 'join_room', code: joined.snapshot.code, name: 'Guest', suitIndex: 1 }));
  const guestJoined = await response;
  assert.equal(guestJoined.snapshot.code, joined.snapshot.code);
  response = nextMessage(guest, m => m.type === 'snapshot' && m.snapshot.hostId === guestJoined.playerId);
  host.terminate();
  await response;
  host = new WebSocket(`ws://127.0.0.1:${port}`); clients.push(host); await once(host, 'open');
  response = nextMessage(host, m => m.type === 'joined');
  host.send(JSON.stringify({ type: 'join_room', code: joined.snapshot.code, token: joined.token, name: 'Host', suitIndex: 0 }));
  const rejoined = await response;
  assert.equal(rejoined.playerId, joined.playerId, 'Reconnecting should restore the original player');
  assert.equal(rejoined.snapshot.hostId, guestJoined.playerId, 'The migrated host should retain control');
  console.log('PASS host migration and token-based reconnect');
  response = nextMessage(guest, m => m.type === 'snapshot' && m.snapshot.phase === 'PLAYING');
  guest.send(JSON.stringify({ type: 'start_match', settings: { playerCount: 6, impostorCount: 1, botBackfill: true } }));
  const { snapshot } = await response;
  assert.equal(snapshot.players.length, 6);
  assert.equal(snapshot.players.filter(p => p.isBot).length, 4);
  const self = snapshot.players.find(p => p.id === guestJoined.playerId);
  assert.ok(self.role);
  assert.ok(snapshot.players.filter(p => p.id !== self.id).every(p => p.role === undefined));
  assert.equal(snapshot.botMemories, undefined);
  assert.ok(snapshot.players.every(p => p.botMemories === undefined));
  response = nextMessage(host, m => m.type === 'snapshot' && m.snapshot.players.some(p => p.id === guestJoined.playerId && !p.connected && p.isBot));
  guest.terminate();
  await response;
  guest = new WebSocket(`ws://127.0.0.1:${port}`); clients.push(guest); await once(guest, 'open');
  response = nextMessage(guest, m => m.type === 'joined');
  guest.send(JSON.stringify({ type: 'join_room', code: joined.snapshot.code, token: guestJoined.token, name: 'Guest', suitIndex: 1 }));
  const restored = await response;
  assert.equal(restored.playerId, guestJoined.playerId);
  assert.equal(restored.snapshot.players.find(p => p.id === guestJoined.playerId).role, self.role, 'Reconnect should preserve the role');
  assert.equal(restored.snapshot.players.find(p => p.id === guestJoined.playerId).isBot, false);
  console.log('PASS in-match reconnect restores the same player and role');
  response = nextMessage(host, m => m.type === 'snapshot' && ['MEETING', 'VOTING'].includes(m.snapshot.phase) &&
    m.snapshot.meeting?.messages.some(message => message.senderId.startsWith('bot-')), 35000);
  const emergencyTimer = setInterval(() => {
    if (host.readyState === WebSocket.OPEN) host.send(JSON.stringify({ type: 'emergency' }));
    if (guest.readyState === WebSocket.OPEN) guest.send(JSON.stringify({ type: 'emergency' }));
  }, 800);
  try {
    const meeting = (await response).snapshot.meeting;
    assert.ok(meeting.messages.some(message => message.senderId.startsWith('bot-') && message.channel === 'all'));
  } finally { clearInterval(emergencyTimer); }
  console.log('PASS WebSocket host and guest, bot backfill, role secrecy, and live bot meeting chat');
} finally {
  for (const socket of clients) socket.terminate();
  server.kill('SIGTERM');
}
