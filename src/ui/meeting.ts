import { GameEngine } from '../game/engine';
import { profileIframeHtml } from '../net/free4talk';
import { ChatNameRef, HintProgress, QuickIconId, SUIT_PALETTES } from '../types';
import { GHOST_PHRASES, QUICK_PHRASES, iconSvg, quickIconSvg, suitPortraitSvg } from './icons';

export interface MeetingCallbacks {
  onVote: (targetId: string) => void;
  onChat: (text: string, iconId?: QuickIconId) => void;
  onHostSkipPhase?: () => void;
}

/**
 * High-contrast Cobalt Industrial Meeting Tablet with clean player plates,
 * instant one-tap voting, speaking highlight, SubRole badge,
 * animated Vote Reveal avatars, and Ghost-only chat channel.
 */
export class MeetingOverlay {
  private el: HTMLDivElement;
  private titleEl: HTMLElement;
  private subtitleEl: HTMLElement;
  private ringFg: SVGCircleElement;
  private timerNumEl: HTMLElement;
  private gridEl: HTMLElement;
  private skipBtn: HTMLButtonElement;
  private skipTallyEl: HTMLElement;
  private chatListEl: HTMLElement;
  private chatInput: HTMLInputElement;
  private quickPanel: HTMLElement;
  private hintEl: HTMLElement;
  private voteStatusEl: HTMLElement;
  private channelNote: HTMLElement;
  private hostSkipBtn: HTMLButtonElement;
  private cb: MeetingCallbacks;
  private lastMsgKey = '';
  private lastGridKey = '';
  private lastSubKey = '';
  private quickGhostMode: boolean | null = null;
  private isComposing = false;
  private selectedVote: string | null = null;
  private confirmBtn: HTMLButtonElement;

  constructor(parent: HTMLElement, cb: MeetingCallbacks) {
    this.cb = cb;
    this.el = document.createElement('div');
    this.el.className = 'modal-backdrop hidden';
    this.el.setAttribute('role', 'dialog');
    this.el.setAttribute('aria-modal', 'true');
    this.el.setAttribute('aria-label', 'Emergency meeting');
    this.el.innerHTML = `
      <div class="meeting-tablet">
        <div class="tablet-screw tl"></div><div class="tablet-screw tr"></div>
        <div class="tablet-screw bl"></div><div class="tablet-screw br"></div>

        <div class="meeting-header">
          <div class="meeting-titles">
            <h2 class="meeting-title" data-title>WHO IS THE IMPOSTOR?</h2>
            <p class="meeting-sub" data-sub></p>
          </div>
          <div class="meeting-header-right">
            <button type="button" class="btn-chip host-skip-btn hidden" data-host-skip title="Advance meeting phase">SKIP TIMER</button>
            <div class="countdown-ring">
              <svg viewBox="0 0 60 60" width="58" height="58" aria-hidden="true">
                <circle cx="30" cy="30" r="24" fill="#0d1522" stroke="#334155" stroke-width="6"/>
                <circle class="ring-fg" cx="30" cy="30" r="24" fill="none" stroke="#22c55e" stroke-width="6" stroke-linecap="round"
                  stroke-dasharray="150.8" stroke-dashoffset="0" transform="rotate(-90 30 30)"/>
              </svg>
              <span class="ring-num" data-timer>30</span>
            </div>
          </div>
        </div>

        <div class="meeting-phase-bar" data-hint role="status">DISCUSSION - Share clues before voting opens</div>

        <div class="meeting-body">
          <div class="meeting-left">
            <div class="vote-grid" data-grid></div>
            <div class="vote-footer">
              <button type="button" class="btn-chunky btn-steel skip-btn" data-skip>SKIP VOTE</button>
              <button type="button" class="btn-chunky confirm-vote hidden" data-confirm-vote>CONFIRM VOTE</button>
              <span class="vote-status-msg" data-vote-status></span>
              <div class="skip-tally" data-skip-tally></div>
            </div>
          </div>

          <div class="meeting-chat">
            <div class="chat-head" data-chat-head>
              <span>MEETING CHAT</span>
              <span class="chat-count" data-chat-count></span>
            </div>
            <div class="ghost-channel-note hidden" data-channel-note>GHOST CHANNEL (hidden from living crew)</div>
            <div class="chat-messages" data-chat-list></div>
            <div class="quick-wheel hidden" data-quick></div>
            <form class="chat-form" data-form>
              <button type="button" class="btn-chip quick-toggle" data-quick-toggle aria-label="Quick phrases" title="Quick phrases">${iconSvg('chat', 15)}<span>QUICK</span></button>
              <input type="text" class="game-input chat-input" data-input maxlength="120" placeholder="Type clue..." aria-label="Chat message" />
              <button type="submit" class="btn-icon-sq send-btn" aria-label="Send message">${iconSvg('send', 18)}</button>
            </form>
          </div>
        </div>
      </div>
    `;
    parent.appendChild(this.el);

    this.titleEl = this.el.querySelector('[data-title]')!;
    this.subtitleEl = this.el.querySelector('[data-sub]')!;
    this.ringFg = this.el.querySelector('.ring-fg') as SVGCircleElement;
    this.timerNumEl = this.el.querySelector('[data-timer]')!;
    this.gridEl = this.el.querySelector('[data-grid]')!;
    this.skipBtn = this.el.querySelector('[data-skip]')!;
    this.confirmBtn = this.el.querySelector('[data-confirm-vote]')!;
    this.skipTallyEl = this.el.querySelector('[data-skip-tally]')!;
    this.chatListEl = this.el.querySelector('[data-chat-list]')!;
    this.chatInput = this.el.querySelector('[data-input]')!;
    this.quickPanel = this.el.querySelector('[data-quick]')!;
    this.hintEl = this.el.querySelector('[data-hint]')!;
    this.voteStatusEl = this.el.querySelector('[data-vote-status]')!;
    this.channelNote = this.el.querySelector('[data-channel-note]')!;
    this.hostSkipBtn = this.el.querySelector('[data-host-skip]') as HTMLButtonElement;
    this.hostSkipBtn.addEventListener('click', () => this.cb.onHostSkipPhase?.());

    this.bind();
  }

  private bind(): void {
    this.gridEl.addEventListener('click', (e) => {
      const card = (e.target as HTMLElement).closest('.vote-card') as HTMLButtonElement | null;
      if (!card || card.disabled) return;
      const pid = card.dataset.pid!;
      this.lastGridKey = '';
      this.selectedVote = pid;
    });

    this.skipBtn.addEventListener('click', () => {
      this.lastGridKey = '';
      this.selectedVote = 'SKIP';
    });

    this.confirmBtn.addEventListener('click', () => {
      if (!this.selectedVote || this.confirmBtn.disabled) return;
      const target = this.selectedVote;
      this.selectedVote = null;
      this.cb.onVote(target);
    });

    this.el.querySelector('[data-quick-toggle]')?.addEventListener('click', () => {
      this.quickPanel.classList.toggle('hidden');
    });

    this.quickPanel.addEventListener('click', (e) => {
      const b = (e.target as HTMLElement).closest('[data-phrase]') as HTMLElement | null;
      if (!b) return;
      const id = b.dataset.phrase;
      const phrase = [...QUICK_PHRASES, ...GHOST_PHRASES].find((q) => q.id === id);
      if (!phrase) return;
      this.quickPanel.classList.add('hidden');
      this.cb.onChat(phrase.text, phrase.icon);
    });

    this.chatInput.addEventListener('compositionstart', () => {
      this.isComposing = true;
    });
    this.chatInput.addEventListener('compositionend', () => {
      this.isComposing = false;
      this.selectedVote = null;
    });

    const form = this.el.querySelector('[data-form]') as HTMLFormElement;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (this.isComposing) return;
      const val = this.chatInput.value.trim();
      if (!val) return;
      this.chatInput.value = '';
      this.cb.onChat(val);
    });
  }

  show(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
    if (!visible) {
      this.lastMsgKey = '';
      this.lastGridKey = '';
      this.lastSubKey = '';
      this.skipTallyEl.innerHTML = '';
      this.quickPanel.classList.add('hidden');
      this.chatInput.value = '';
      this.chatInput.blur();
      this.isComposing = false;
    }
  }

  update(
    engine: GameEngine,
    votingOpen: boolean,
    revealingVotes: boolean,
    hints: HintProgress,
    isHost = false
  ): void {
    const meeting = engine.meeting;
    if (!meeting) return;
    const local = engine.localPlayer;
    const canVote = votingOpen && !revealingVotes && Boolean(local && local.alive && !meeting.votes[local.id]);
    this.hostSkipBtn.classList.toggle('hidden', !(isHost && !revealingVotes));
    this.hostSkipBtn.textContent = votingOpen ? 'END VOTE' : 'END TALK';

    this.titleEl.textContent = revealingVotes
      ? 'VOTE RESULTS'
      : votingOpen
        ? local?.alive ? 'CAST YOUR VOTE' : 'CREW VOTING'
        : meeting.reason === 'body' ? 'BODY REPORTED' : 'EMERGENCY MEETING';

    if (meeting.reason === 'body') {
      const subKey = `body:${meeting.bodyF4tId ?? ''}:${meeting.bodyName ?? ''}:${meeting.bodyRoomName ?? 'CORRIDOR'}`;
      if (subKey !== this.lastSubKey) {
        this.lastSubKey = subKey;
        const bodyHtml = meeting.bodyF4tId
          ? profileIframeHtml('name', meeting.bodyF4tId, {
              width: '104px',
              height: '16px',
              fontSize: '12px',
              fontWeight: '800',
              color: '#cbd5e1',
              textAlign: 'left',
              lineHeight: '16px',
            })
          : escapeHtml(meeting.bodyName ?? 'Crewmate');
        this.subtitleEl.innerHTML = `${bodyHtml} found in ${escapeHtml(meeting.bodyRoomName ?? 'CORRIDOR')}`;
      }
    } else {
      const caller = engine.players.find((p) => p.id === meeting.callerId);
      const callerF4tId = meeting.callerF4tId ?? caller?.f4tId;
      const subKey = `call:${callerF4tId ?? ''}:${caller?.name ?? ''}`;
      if (subKey !== this.lastSubKey) {
        this.lastSubKey = subKey;
        const callerHtml = callerF4tId
          ? profileIframeHtml('name', callerF4tId, {
              width: '104px',
              height: '16px',
              fontSize: '12px',
              fontWeight: '800',
              color: '#cbd5e1',
              textAlign: 'left',
              lineHeight: '16px',
            })
          : escapeHtml(caller?.name ?? 'Crewmate');
        this.subtitleEl.innerHTML = `Called by ${callerHtml}`;
      }
    }

    const totalMs = Math.max(1000, (votingOpen ? engine.settings.votingTime : engine.settings.discussionTime) * 1000);
    const remMs = revealingVotes ? 0 : Math.max(0, meeting.phaseEndsAt - performance.now());
    const frac = revealingVotes ? 0 : Math.min(1, remMs / totalMs);
    this.ringFg.style.strokeDashoffset = String(150.8 * (1 - frac));
    this.ringFg.style.stroke = revealingVotes ? '#22c55e' : votingOpen ? (remMs < 10000 ? '#ef4444' : '#22c55e') : '#f59e0b';
    this.timerNumEl.textContent = revealingVotes ? 'OK' : String(Math.ceil(remMs / 1000));

    const livingPlayers = engine.players.filter((p) => p.alive);
    const votesCast = livingPlayers.filter((p) => Boolean(meeting.votes[p.id])).length;
    const localVotedFor = local ? meeting.votes[local.id] : undefined;

    const isSpectator = Boolean(local && local.inMatch === false);
    const isGhost = Boolean(local && !isSpectator && !local.alive);

    this.hintEl.classList.remove('hidden', 'is-discuss', 'is-vote', 'is-done');
    if (revealingVotes) {
      this.hintEl.textContent = 'VOTE RESULTS - Counting votes...';
      this.hintEl.classList.add('is-done');
    } else if (!votingOpen) {
      this.hintEl.textContent = isSpectator
        ? 'WATCHING - Spectators observe discussion and voting.'
        : isGhost
          ? 'Ghosts can watch and chat with other ghosts.'
          : 'Discuss clues, then vote.';
      this.hintEl.classList.add('is-discuss');
    } else if (isSpectator) {
      this.hintEl.textContent = `VOTING - ${votesCast}/${livingPlayers.length} voted (Spectating)`;
      this.hintEl.classList.add('is-vote');
    } else if (isGhost) {
      this.hintEl.textContent = `VOTING - ${votesCast}/${livingPlayers.length} voted (Ghosts observe)`;
      this.hintEl.classList.add('is-vote');
    } else if (localVotedFor) {
      this.hintEl.textContent = `VOTE LOCKED - ${votesCast}/${livingPlayers.length} voted. Waiting for crew...`;
      this.hintEl.classList.add('is-done');
    } else if (this.selectedVote) {
      this.hintEl.textContent = this.selectedVote === 'SKIP' ? 'Skip: no vote for a player.' : 'Check your selection, then confirm.';
      this.hintEl.classList.add('is-vote');
    } else if (hints.voted) {
      this.hintEl.textContent = `VOTING - ${votesCast}/${livingPlayers.length} voted`;
      this.hintEl.classList.add('is-vote');
    } else {
      this.hintEl.textContent = `Select a player or skip (${votesCast}/${livingPlayers.length} voted)`;
      this.hintEl.classList.add('is-vote');
    }

    this.voteStatusEl.textContent =
      revealingVotes
        ? ''
        : localVotedFor === 'SKIP'
          ? 'You skipped'
          : localVotedFor
            ? 'Vote locked'
            : '';

    this.channelNote.classList.toggle('hidden', !isGhost);
    this.chatInput.disabled = isSpectator;
    this.chatInput.placeholder = isSpectator ? 'Spectators cannot chat' : 'Type clue...';
    const quickBtn = this.el.querySelector('[data-quick-toggle]') as HTMLButtonElement | null;
    const sendBtn = this.el.querySelector('.send-btn') as HTMLButtonElement | null;
    if (quickBtn) quickBtn.disabled = isSpectator;
    if (sendBtn) sendBtn.disabled = isSpectator;
    if (isSpectator) this.quickPanel.classList.add('hidden');

    if (this.quickGhostMode !== isGhost) {
      this.quickGhostMode = isGhost;
      const list = isGhost ? GHOST_PHRASES : QUICK_PHRASES;
      this.quickPanel.innerHTML = list
        .map((q) => `<button type="button" class="quick-chip" data-phrase="${q.id}">${quickIconSvg(q.icon, 16)}<span>${q.label}</span></button>`)
        .join('');
    }

    this.skipBtn.classList.toggle('hidden', !local?.alive && !revealingVotes);
    this.skipBtn.textContent = revealingVotes ? 'SKIPPED' : 'SKIP VOTE';
    this.skipBtn.disabled = !canVote;
    this.skipBtn.classList.toggle('is-chosen', localVotedFor === 'SKIP' || (canVote && this.selectedVote === 'SKIP'));
    if (!canVote) this.selectedVote = null;
    this.confirmBtn.classList.toggle('hidden', !canVote || !this.selectedVote);
    this.confirmBtn.disabled = !canVote || !this.selectedVote;

    // Highlight latest speaker card briefly (spectators do not see ghost-channel messages)
    const visibleMsgs = meeting.messages.filter((m) => m.channel !== 'ghost' || isGhost);
    const latestMsg = visibleMsgs[visibleMsgs.length - 1];
    const speakerId = latestMsg && !latestMsg.system && performance.now() - latestMsg.timestamp < 3200
      ? latestMsg.senderId
      : '';

    const votesSig = Object.entries(meeting.votes)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(',');
    const gridKey = [
      canVote ? '1' : '0',
      revealingVotes ? 'R' : 'N',
      engine.settings.anonymousVotes ? 'A' : 'P',
      local?.role ?? '',
      localVotedFor ?? '',
      this.selectedVote ?? '',
      speakerId,
      engine.players
        .map((p) => `${p.id}:${p.alive ? 1 : 0}:${p.connected ? 1 : 0}:${p.name}:${p.suitIndex}:${p.f4tId ?? ''}:${p.cardStyle ?? ''}:${meeting.votes[p.id] ?? ''}`)
        .join(','),
      votesSig,
    ].join('|');

    if (gridKey !== this.lastGridKey) {
      this.lastGridKey = gridKey;
      const anon = engine.settings.anonymousVotes;
      const allVoteTargets = Object.values(meeting.votes);
      // Show living players first so active suspects are effortless to scan; exclude spectators
      const ordered = engine.players
        .filter((p) => p.inMatch !== false)
        .sort((a, b) => Number(b.alive) - Number(a.alive));
      const cardsHtml = ordered
        .map((p) => {
          const suit = SUIT_PALETTES[p.suitIndex] ?? SUIT_PALETTES[0];
          const voted = Boolean(meeting.votes[p.id]);
          const isCaller = p.id === meeting.callerId;
          const isMyPick = (localVotedFor === p.id || (canVote && this.selectedVote === p.id)) && !revealingVotes;
          const isSpeaking = p.id === speakerId && p.alive;
          const isAllyImp = local?.role === 'IMPOSTOR' && p.role === 'IMPOSTOR';
          const mySubTag = p.isLocal && p.subRole !== 'STANDARD' ? p.subRole : '';
          const voters = revealingVotes && !anon
            ? engine.players.filter((v) => meeting.votes[v.id] === p.id)
            : [];
          const voteCount = revealingVotes
            ? anon
              ? allVoteTargets.filter((t) => t === p.id).length
              : voters.length
            : 0;

          const cardStyle = p.cardStyle ?? 'ivory';
          const isDarkCard = cardStyle === 'stars';
          return `
            <div class="vote-card-wrap ${!p.alive ? 'is-down' : ''} ${isMyPick ? 'is-my-pick' : ''} ${isSpeaking ? 'is-speaking' : ''}">
              <button type="button" class="vote-card card-${escapeHtml(cardStyle)}" style="--suit-c:${suit.body}" data-pid="${escapeHtml(p.id)}" aria-pressed="${isMyPick}" ${!canVote || !p.alive ? 'disabled' : ''}>
                <div class="vote-avatar" style="background:${suit.body}22;border-color:${suit.body}">${suitPortraitSvg(p.suitIndex, 34, p.visorTint, p.hat)}</div>
                <div class="vote-info">
                  <span class="vote-name ${isAllyImp ? 'imp-name' : ''}">${p.f4tId ? profileIframeHtml('name', p.f4tId, { width: '112px', height: '18px', fontSize: '13px', color: isAllyImp ? '#ef4444' : isDarkCard ? '#f8fafc' : '#0f172a' }) : escapeHtml(p.name)}</span>
                  <div class="vote-meta-row">
                    ${p.f4tId ? '' : `<span class="vote-suit">${suit.name}</span>`}
                    ${p.isLocal ? `<em class="you-tag">YOU</em>` : ''}
                    ${!p.connected ? `<em class="dc-tag">DC</em>` : ''}
                    ${mySubTag ? `<em class="sub-role-tag">${escapeHtml(mySubTag)}</em>` : ''}
                    ${!p.alive ? `<em class="out-tag">OUT</em>` : ''}
                  </div>
                  ${
                    voteCount > 0
                      ? `<div class="voter-pips">${
                          anon
                            ? Array.from({ length: voteCount }, () => `<span class="anon-vote-dot" title="Anonymous vote">?</span>`).join('')
                            : voters
                                .map((v) => `<span class="voter-pip" title="${v.f4tId ? 'Voted' : escapeHtml(v.name)}">${suitPortraitSvg(v.suitIndex, 18, v.visorTint, v.hat)}</span>`)
                                .join('')
                        }</div>`
                      : ''
                  }
                </div>
                <div class="vote-badges">
                  ${isCaller ? `<span class="badge-caller" title="Called meeting">${iconSvg('report', 12)}</span>` : ''}
                  ${isMyPick ? `<span class="badge-my-pick" title="Your vote">${iconSvg('check', 12)}</span>` : ''}
                  ${voted && p.alive && !revealingVotes ? `<span class="badge-voted">VOTED</span>` : ''}
                  ${!p.alive ? `<span class="badge-out">${iconSvg('close', 14)}</span>` : ''}
                  ${revealingVotes && voteCount > 0 ? `<span class="badge-tally">${voteCount}</span>` : ''}
                </div>
              </button>
            </div>
          `;
        })
        .join('');
      this.gridEl.innerHTML = cardsHtml;

      if (revealingVotes) {
        if (anon) {
          const skipCount = allVoteTargets.filter((t) => t === 'SKIP').length;
          this.skipTallyEl.innerHTML = skipCount > 0
            ? `<span class="badge-tally">${skipCount}</span>` +
              Array.from({ length: skipCount }, () => `<span class="anon-vote-dot" title="Anonymous skip">?</span>`).join('')
            : '';
        } else {
          const skippers = engine.players.filter((v) => meeting.votes[v.id] === 'SKIP');
          this.skipTallyEl.innerHTML = skippers.length > 0
            ? `<span class="badge-tally">${skippers.length}</span>` +
              skippers
                .map((v) => `<span class="voter-pip" title="${v.f4tId ? 'Skipped' : escapeHtml(v.name)}">${suitPortraitSvg(v.suitIndex, 22, v.visorTint, v.hat)}</span>`)
                .join('')
            : '';
        }
      } else {
        this.skipTallyEl.innerHTML = '';
      }
    }

    const msgKey = visibleMsgs.map((m) => m.id).join(',');
    if (msgKey !== this.lastMsgKey) {
      const chatCountEl = this.el.querySelector('[data-chat-count]');
      const playerMsgCount = visibleMsgs.filter((m) => !m.system).length;
      if (chatCountEl) chatCountEl.textContent = playerMsgCount > 0 ? String(playerMsgCount) : '';
      const wasNearBottom =
        this.chatListEl.scrollHeight - this.chatListEl.scrollTop - this.chatListEl.clientHeight < 64;
      this.lastMsgKey = msgKey;
      this.chatListEl.innerHTML = visibleMsgs
        .map((m) => {
          if (m.system) {
            return `<div class="chat-msg is-system">${renderTextWithF4TRefs(m.text, m.nameRefs, '#fde047')}</div>`;
          }
          const suit = SUIT_PALETTES[m.suitIndex] ?? SUIT_PALETTES[0];
          const isMe = m.senderId === local?.id;
          const nameHtml = m.senderF4tId
            ? profileIframeHtml('name', m.senderF4tId, { width: '96px', height: '15px', fontSize: '11px', color: isMe ? '#1d4ed8' : '#0f172a' })
            : escapeHtml(m.senderName);
          return `
            <div class="chat-msg ${isMe ? 'is-me' : ''} ${m.channel === 'ghost' ? 'is-ghost' : ''}">
              ${isMe ? '' : `<span class="chat-dot" style="background:${suit.body}"></span>`}
              <div class="chat-bubble">
                <strong>${isMe ? 'You' : nameHtml}${m.channel === 'ghost' ? ' (GHOST)' : ''}</strong>
                <div class="chat-text">
                  ${m.iconId ? `<span class="chat-icon">${quickIconSvg(m.iconId, 14)}</span>` : ''}
                  <span>${renderTextWithF4TRefs(m.text, m.nameRefs, '#0f172a')}</span>
                </div>
              </div>
            </div>
          `;
        })
        .join('');
      if (wasNearBottom) {
        this.chatListEl.scrollTop = this.chatListEl.scrollHeight;
      }
    }
  }

  destroy(): void {
    this.el.remove();
  }
}

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function renderTextWithF4TRefs(text: string, nameRefs: ChatNameRef[] | undefined, color: string): string {
  if (!nameRefs || nameRefs.length === 0) return escapeHtml(text);
  const valid = nameRefs.filter(
    (r) => typeof r?.name === 'string' && r.name.length > 0 && typeof r?.f4tId === 'string' && r.f4tId.length > 0
  );
  if (valid.length === 0) return escapeHtml(text);
  const sorted = [...valid].sort((a, b) => b.name.length - a.name.length);
  const lookup = new Map<string, string>();
  for (const r of sorted) {
    lookup.set(r.name.toLowerCase(), r.f4tId);
  }
  const pattern = new RegExp(`\\b(${sorted.map((r) => escapeRegex(r.name)).join('|')})\\b`, 'gi');
  let out = '';
  let lastIdx = 0;
  for (const match of text.matchAll(pattern)) {
    const idx = match.index ?? 0;
    const raw = match[0];
    out += escapeHtml(text.slice(lastIdx, idx));
    const f4tId = lookup.get(raw.toLowerCase());
    if (f4tId) {
      out += profileIframeHtml('name', f4tId, {
        width: '92px',
        height: '15px',
        fontSize: '11px',
        fontWeight: '800',
        color,
        textAlign: 'center',
        lineHeight: '15px',
      });
    } else {
      out += escapeHtml(raw);
    }
    lastIdx = idx + raw.length;
  }
  out += escapeHtml(text.slice(lastIdx));
  return out;
}
