/** Evidence kept only on the authoritative server, never in player snapshots. */
function memory(room, bot) {
  room.botMemories ??= new Map();
  if (!room.botMemories.has(bot.id)) {
    room.botMemories.set(bot.id, {
      suspicion: new Map(), trust: new Map(), sightings: new Map(), nearBodies: new Map(),
      vents: new Set(), eliminations: new Set(), visuals: new Set(), lastRoom: 'ATRIUM',
      chatAt: 0, chatted: false,
    });
  }
  return room.botMemories.get(bot.id);
}

function vision(room) {
  return (room.sabotage?.id === 'lights' ? 200 : 350) * room.settings.visionMultiplier;
}
function canWitness(room, observer, target, canSee, now) {
  return observer.alive && !observer.inVentId &&
    Math.hypot(observer.x - target.x, observer.y - target.y) <= vision(room) &&
    canSee(observer.x, observer.y, target.x, target.y, room, now);
}
function crewWitnesses(room) {
  return [...room.players.values()].filter((p) => p.isBot && p.alive && !p.inVentId && p.role === 'CREW');
}

export function observeBots(room, now, dt, canSee, getRoomAt) {
  for (const bot of crewWitnesses(room)) {
    const mem = memory(room, bot);
    mem.lastRoom = getRoomAt(bot.x, bot.y).name;
    for (const other of room.players.values()) {
      if (!other.alive || other.inVentId || other.id === bot.id || !canWitness(room, bot, other, canSee, now)) continue;
      const apparentId = other.disguisePlayerId || other.id;
      if (apparentId === bot.id) continue;
      mem.sightings.set(apparentId, { room: getRoomAt(other.x, other.y).name, time: now });
      if (!room.bodies.length && Math.hypot(other.x - bot.x, other.y - bot.y) < 180) {
        mem.trust.set(apparentId, Math.min(3, (mem.trust.get(apparentId) || 0) + 0.6 * dt));
      }
      for (const body of room.bodies) {
        if (Math.hypot(other.x - body.x, other.y - body.y) >= 175 || !canWitness(room, bot, body, canSee, now)) continue;
        if (!mem.nearBodies.has(body.id)) mem.nearBodies.set(body.id, new Set());
        mem.nearBodies.get(body.id).add(apparentId);
      }
    }
  }
}

export function recordBotVent(room, player, now, canSee) {
  const apparentId = player.disguisePlayerId || player.id;
  for (const bot of crewWitnesses(room)) {
    if (bot.id === player.id || bot.id === apparentId || !canWitness(room, bot, player, canSee, now)) continue;
    const mem = memory(room, bot);
    if (!mem.vents.has(apparentId)) {
      mem.vents.add(apparentId);
      mem.suspicion.set(apparentId, Math.min(12, (mem.suspicion.get(apparentId) || 0) + (room.settings.enableEngineer ? 0.8 : 5.5)));
    }
  }
}

export function recordBotElimination(room, killer, victim, now, canSee) {
  const apparentId = killer.disguisePlayerId || killer.id;
  for (const bot of crewWitnesses(room)) {
    if (bot.id === apparentId || bot.id === killer.id || !canWitness(room, bot, victim, canSee, now) || !canWitness(room, bot, killer, canSee, now)) continue;
    const mem = memory(room, bot);
    mem.eliminations.add(apparentId);
    mem.suspicion.set(apparentId, 12);
  }
}

export function recordBotVisual(room, player, now, canSee) {
  if (!room.settings.visualTasks || !player.alive) return;
  for (const bot of crewWitnesses(room)) {
    if (bot.id === player.id || !canWitness(room, bot, player, canSee, now)) continue;
    const mem = memory(room, bot);
    mem.visuals.add(player.id);
    mem.trust.set(player.id, (mem.trust.get(player.id) || 0) + 4);
  }
}

export function prepareBotMeeting(room, now, random = Math.random) {
  for (const bot of room.players.values()) {
    if (!bot.isBot || !bot.alive) continue;
    const mem = memory(room, bot);
    for (const id of mem.nearBodies.keys()) if (id !== room.meeting?.bodyId) mem.nearBodies.delete(id);
    for (const [id, sighting] of mem.sightings) if (now - sighting.time > 45000) mem.sightings.delete(id);
    mem.chatted = false;
    mem.chatAt = now + 1600 + 1100 + random() * Math.max(2400, room.settings.discussionTime * 720 + 2400);
    bot.botVoteAt = 0;
  }
}

export function resetBotRound(room) {
  for (const mem of room.botMemories?.values() ?? []) {
    mem.vents.clear(); mem.eliminations.clear(); mem.sightings.clear(); mem.nearBodies.clear();
    for (const [id, score] of mem.suspicion) mem.suspicion.set(id, score * 0.1);
  }
}

export function emitBotStatements(room, now, roomNames, random = Math.random) {
  if (!room.meeting) return false;
  let changed = false;
  const aliveById = (id) => { const p = room.players.get(id); return p?.alive ? p : null; };
  for (const bot of room.players.values()) {
    if (!bot.isBot || !bot.alive) continue;
    const mem = memory(room, bot);
    if (mem.chatted || now < mem.chatAt) continue;
    mem.chatted = true;
    let text;
    let icon = 'check';
    if (bot.role === 'CREW') {
      const killer = [...mem.eliminations].map(aliveById).find(Boolean);
      const venter = [...mem.vents].map(aliveById).find(Boolean);
      const near = [...(mem.nearBodies.get(room.meeting.bodyId) || [])].map(aliveById).find(Boolean);
      const visual = [...mem.visuals].map(aliveById).find(Boolean);
      const sighting = [...mem.sightings].filter(([id, s]) => aliveById(id) && now - s.time < 35000).sort((a, b) => b[1].time - a[1].time)[0];
      if (killer) { text = `I saw ${killer.name} eliminate someone.`; icon = 'alert'; }
      else if (venter) { text = `I saw ${venter.name} use a vent.`; icon = 'alert'; }
      else if (near) { text = `I saw ${near.name} near the body in ${room.meeting.bodyRoomName}.`; icon = 'eye'; }
      else if (visual) { text = `I saw ${visual.name} complete a visual task.`; icon = 'shield'; }
      else if (sighting && random() < 0.72) { text = `Saw ${aliveById(sighting[0]).name} in ${sighting[1].room} ${Math.max(2, Math.round((now - sighting[1].time) / 1000))}s ago.`; icon = 'search'; }
      else { const lines = [`I was in ${mem.lastRoom}.`, 'Where was everyone?', 'Any real proof yet?', 'Skip if we have no proof.']; text = lines[Math.floor(random() * lines.length)]; }
    } else {
      const crew = [...room.players.values()].filter((p) => p.alive && p.role === 'CREW');
      const name = roomNames[Math.floor(random() * roomNames.length)];
      if (crew.length && random() < 0.38) { text = `${crew[Math.floor(random() * crew.length)].name} was quiet near ${name}.`; icon = 'eye'; }
      else text = `I was doing tasks in ${name}.`;
    }
    room.meeting.messages.push({ id: `bot-${bot.id}-${now}`, senderId: bot.id, senderName: bot.name, suitIndex: bot.suitIndex, text, iconId: icon, timestamp: now, channel: 'all' });
    if (room.meeting.messages.length > 72) room.meeting.messages.splice(1, 1);
    changed = true;
  }
  return changed;
}

/** Vote using personal evidence and public testimony, with no hidden role knowledge for crew. */
export function chooseBotVote(room, bot, random = Math.random) {
  const alive = [...room.players.values()].filter((p) => p.alive && p.id !== bot.id);
  if (bot.role === 'IMPOSTOR') {
    const crew = alive.filter((p) => p.role === 'CREW');
    return crew.length && random() >= 0.5 ? crew[Math.floor(random() * crew.length)].id : 'SKIP';
  }
  const mem = memory(room, bot);
  const texts = (room.meeting?.messages ?? []).filter((message) => {
    const sender = room.players.get(message.senderId);
    return message.channel === 'all' && !message.system && sender?.alive && sender.id !== bot.id;
  }).map((message) => message.text.trim().toLowerCase());
  let choice = 'SKIP';
  let bestScore = 1.6;
  for (const player of alive) {
    const name = player.name.toLowerCase();
    let score = (mem.suspicion.get(player.id) || 0) - (mem.trust.get(player.id) || 0) * 0.8 + random() * 0.55;
    if (mem.nearBodies.get(room.meeting?.bodyId)?.has(player.id)) score += 2.8;
    if (mem.visuals.has(player.id)) score -= 4;
    if (texts.some((text) => text === `i saw ${name} eliminate someone.` || text === `i saw ${name} eliminate someone`)) score += 4;
    if (texts.some((text) => text === `i saw ${name} use a vent.` || text === `i saw ${name} use a vent`)) score += room.settings.enableEngineer ? 0.8 : 2.2;
    if (texts.some((text) => text.startsWith(`i saw ${name} near the body in `))) score += 1.4;
    if (score > bestScore) { bestScore = score; choice = player.id; }
  }
  return choice;
}
