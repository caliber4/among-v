import { GameEngine } from '../game/engine';
import { profileIframeHtml } from '../net/free4talk';
import { HintProgress, QuickIconId, SUIT_PALETTES } from '../types';
import { GHOST_PHRASES, QUICK_PHRASES, iconSvg, quickIconSvg, suitPortraitSvg } from './icons';

export interface MeetingCallbacks {
  onVote: (targetId: string) => void;
  onChat: (text: string, iconId?: QuickIconId) => void;
  onHostSkipPhase?: () => void;
}

/**
 * High-contrast Cobalt Industrial Meeting Tablet with crisp ivory player plates,
 * two-tap Confirm + Cancel safety buttons, speaking highlight, SubRole badge,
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
  private channelNote: HTMLElement;
  private hostSkipBtn: HTMLButtonElement;
  private cb: MeetingCallbacks;
  private selectedId: string | null = null;
  private lastMsgKey = '';
  private lastGridKey = '';
  private quickGhostMode: boolean | null = null;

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

        <div class="meeting-hint hidden" data-hint>Tap a player card to vote, or press SKIP.</div>

        <div class="meeting-body">
          <div class="meeting-left">
            <div class="vote-grid" data-grid></div>
            <div class="vote-footer">
              <button type="button" class="btn-chunky btn-steel skip-btn" data-skip>SKIP VOTE</button>
              <div class="skip-tally" data-skip-tally></div>
            </div>
          </div>

          <div class="meeting-chat">
            <div class="ghost-channel-note hidden" data-channel-note>GHOST CHANNEL (hidden from living crew)</div>
            <div class="chat-messages" data-chat-list></div>
            <div class="quick-wheel hidden" data-quick></div>
            <form class="chat-form" data-form>
              <button type="button" class="btn-icon-sq quick-toggle" data-quick-toggle aria-label="Quick phrases">${iconSvg('chat', 18)}</button>
              <input type="text" class="game-input chat-input" data-input maxlength="100" placeholder="Type clue..." aria-label="Chat message" />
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
    this.skipTallyEl = this.el.querySelector('[data-skip-tally]')!;
    this.chatListEl = this.el.querySelector('[data-chat-list]')!;
    this.chatInput = this.el.querySelector('[data-input]')!;
    this.quickPanel = this.el.querySelector('[data-quick]')!;
    this.hintEl = this.el.querySelector('[data-hint]')!;
    this.channelNote = this.el.querySelector('[data-channel-note]')!;
    this.hostSkipBtn = this.el.querySelector('[data-host-skip]') as HTMLButtonElement;
    this.hostSkipBtn.addEventListener('click', () => this.cb.onHostSkipPhase?.());

    this.bind();
  }

  private bind(): void {
    this.gridEl.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      const cancelBtn = target.closest('[data-cancel-vote]') as HTMLButtonElement | null;
      if (cancelBtn) {
        this.selectedId = null;
        this.lastGridKey = '';
        return;
      }
      const confirmBtn = target.closest('[data-confirm-vote]') as HTMLButtonElement | null;
      if (confirmBtn) {
        const pid = confirmBtn.dataset.confirmVote!;
        this.selectedId = null;
        this.lastGridKey = '';
        this.cb.onVote(pid);
        return;
      }
      const card = target.closest('.vote-card') as HTMLButtonElement | null;
      if (!card || card.disabled) return;
      const pid = card.dataset.pid!;
      this.selectedId = this.selectedId === pid ? null : pid;
      this.lastGridKey = '';
    });

    this.skipBtn.addEventListener('click', () => {
      this.selectedId = null;
      this.lastGridKey = '';
      this.cb.onVote('SKIP');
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

    const form = this.el.querySelector('[data-form]') as HTMLFormElement;
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = this.chatInput.value.trim();
      if (!val) return;
      this.chatInput.value = '';
      this.cb.onChat(val);
    });
  }

  show(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
    if (!visible) {
      this.selectedId = null;
      this.lastMsgKey = '';
      this.lastGridKey = '';
      this.skipTallyEl.innerHTML = '';
      this.quickPanel.classList.add('hidden');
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
    this.hostSkipBtn.textContent = votingOpen ? 'END VOTE' : 'VOTE NOW';

    this.titleEl.textContent = revealingVotes
      ? 'VOTE RESULTS'
      : votingOpen
        ? 'CAST YOUR VOTE'
        : 'WHO IS SUS?';

    if (meeting.reason === 'body') {
      this.subtitleEl.textContent = `${meeting.bodyName ?? 'Crewmate'} found in ${meeting.bodyRoomName ?? 'CORRIDOR'}`;
    } else {
      const caller = engine.players.find((p) => p.id === meeting.callerId);
      this.subtitleEl.textContent = `Called by ${caller?.name ?? 'Crewmate'}`;
    }

    const totalMs = Math.max(1000, (votingOpen ? engine.settings.votingTime : engine.settings.discussionTime) * 1000);
    const remMs = revealingVotes ? 0 : Math.max(0, meeting.phaseEndsAt - performance.now());
    const frac = revealingVotes ? 0 : Math.min(1, remMs / totalMs);
    this.ringFg.style.strokeDashoffset = String(150.8 * (1 - frac));
    this.ringFg.style.stroke = revealingVotes ? '#22c55e' : votingOpen ? (remMs < 10000 ? '#ef4444' : '#22c55e') : '#f59e0b';
    this.timerNumEl.textContent = revealingVotes ? 'OK' : String(Math.ceil(remMs / 1000));

    this.hintEl.classList.toggle('hidden', !canVote || hints.voted);
    this.channelNote.classList.toggle('hidden', Boolean(local?.alive));

    const isGhost = Boolean(local && !local.alive);
    if (this.quickGhostMode !== isGhost) {
      this.quickGhostMode = isGhost;
      const list = isGhost ? GHOST_PHRASES : QUICK_PHRASES;
      this.quickPanel.innerHTML = list
        .map((q) => `<button type="button" class="quick-chip" data-phrase="${q.id}">${quickIconSvg(q.icon, 16)}<span>${q.label}</span></button>`)
        .join('');
    }

    const localVotedFor = local ? meeting.votes[local.id] : undefined;
    this.skipBtn.disabled = !canVote;
    this.skipBtn.classList.toggle('is-chosen', localVotedFor === 'SKIP');

    // Highlight latest speaker card briefly
    const visibleMsgs = meeting.messages.filter((m) => m.channel !== 'ghost' || !local?.alive);
    const latestMsg = visibleMsgs[visibleMsgs.length - 1];
    const speakerId = latestMsg && !latestMsg.system && performance.now() - latestMsg.timestamp < 3200
      ? latestMsg.senderId
      : '';

    const gridKey = [
      canVote ? '1' : '0',
      revealingVotes ? 'R' : 'N',
      this.selectedId ?? '',
      localVotedFor ?? '',
      speakerId,
      engine.players.map((p) => `${p.id}:${p.alive ? 1 : 0}:${meeting.votes[p.id] ?? ''}`).join(','),
    ].join('|');

    if (gridKey !== this.lastGridKey) {
      this.lastGridKey = gridKey;
      const cardsHtml = engine.players
        .map((p) => {
          const suit = SUIT_PALETTES[p.suitIndex] ?? SUIT_PALETTES[0];
          const voted = Boolean(meeting.votes[p.id]);
          const isCaller = p.id === meeting.callerId;
          const isSelected = canVote && this.selectedId === p.id;
          const isSpeaking = p.id === speakerId && p.alive;
          const isAllyImp = local?.role === 'IMPOSTOR' && p.role === 'IMPOSTOR';
          const mySubTag = p.isLocal && p.subRole !== 'STANDARD' ? p.subRole : '';
          const voters = revealingVotes
            ? engine.players.filter((v) => meeting.votes[v.id] === p.id)
            : [];

          const cardStyle = p.cardStyle ?? 'ivory';
          return `
            <div class="vote-card-wrap ${!p.alive ? 'is-down' : ''} ${isSelected ? 'is-selected' : ''} ${isSpeaking ? 'is-speaking' : ''}">
              <button type="button" class="vote-card card-${cardStyle}" data-pid="${p.id}" ${!canVote || !p.alive ? 'disabled' : ''}>
                <div class="vote-avatar" style="background:${suit.body}22;border-color:${suit.body}">${suitPortraitSvg(p.suitIndex, 38, p.visorTint, p.hat)}</div>
                <div class="vote-info">
                  <span class="vote-name ${isAllyImp ? 'imp-name' : ''}">${p.f4tId ? profileIframeHtml('name', p.f4tId, { width: '108px', height: '18px', fontSize: '12px', color: isAllyImp ? '#b91c1c' : cardStyle === 'stars' ? '#f8fafc' : '#0f172a' }) : escapeHtml(p.name)}${mySubTag ? ` <em>${mySubTag}</em>` : ''}</span>
                  <span class="vote-suit">${suit.name}</span>
                  ${
                    voters.length > 0
                      ? `<div class="voter-pips">${voters
                          .map((v) =>
                            engine.settings.anonymousVotes
                              ? `<span class="anon-vote-dot" title="Anonymous vote">?</span>`
                              : `<span class="voter-pip" title="${escapeHtml(v.name)}">${suitPortraitSvg(v.suitIndex, 20, v.visorTint, v.hat)}</span>`
                          )
                          .join('')}</div>`
                      : ''
                  }
                </div>
                <div class="vote-badges">
                  ${isCaller ? `<span class="badge-caller" title="Called meeting">${iconSvg('report', 12)}</span>` : ''}
                  ${voted && p.alive && !revealingVotes ? `<span class="badge-voted">VOTED</span>` : ''}
                  ${!p.alive ? `<span class="badge-out">${iconSvg('close', 16)}</span>` : ''}
                  ${revealingVotes && voters.length > 0 ? `<span class="badge-tally">${voters.length}</span>` : ''}
                </div>
              </button>
              ${
                isSelected
                  ? `<div class="vote-confirm-pair">
                      <button type="button" class="confirm-vote-btn" data-confirm-vote="${p.id}" aria-label="Confirm vote for ${escapeHtml(p.name)}">${iconSvg('check', 18)}</button>
                      <button type="button" class="cancel-vote-btn" data-cancel-vote aria-label="Cancel vote">${iconSvg('close', 16)}</button>
                    </div>`
                  : ''
              }
            </div>
          `;
        })
        .join('');
      this.gridEl.innerHTML = cardsHtml;

      if (revealingVotes) {
        const skippers = engine.players.filter((v) => meeting.votes[v.id] === 'SKIP');
        this.skipTallyEl.innerHTML = skippers.length > 0
          ? `<span class="badge-tally">${skippers.length}</span>` +
            skippers
              .map((v) =>
                engine.settings.anonymousVotes
                  ? `<span class="anon-vote-dot" title="Anonymous skip">?</span>`
                  : `<span class="voter-pip" title="${escapeHtml(v.name)}">${suitPortraitSvg(v.suitIndex, 22, v.visorTint)}</span>`
              )
              .join('')
          : '';
      } else {
        this.skipTallyEl.innerHTML = '';
      }
    }

    const msgKey = `${visibleMsgs.length}:${visibleMsgs[visibleMsgs.length - 1]?.id ?? ''}:${visibleMsgs[0]?.id ?? ''}`;
    if (msgKey !== this.lastMsgKey) {
      const wasNearBottom =
        this.chatListEl.scrollHeight - this.chatListEl.scrollTop - this.chatListEl.clientHeight < 64;
      this.lastMsgKey = msgKey;
      this.chatListEl.innerHTML = visibleMsgs
        .map((m) => {
          if (m.system) {
            return `<div class="chat-msg is-system">${escapeHtml(m.text)}</div>`;
          }
          const suit = SUIT_PALETTES[m.suitIndex] ?? SUIT_PALETTES[0];
          const isMe = m.senderId === local?.id;
          const nameHtml = m.senderF4tId
            ? profileIframeHtml('name', m.senderF4tId, { width: '96px', height: '15px', fontSize: '11px', color: isMe ? '#9a3412' : '#0f172a' })
            : escapeHtml(m.senderName);
          return `
            <div class="chat-msg ${isMe ? 'is-me' : ''} ${m.channel === 'ghost' ? 'is-ghost' : ''}">
              <span class="chat-dot" style="background:${suit.body}"></span>
              <div class="chat-bubble">
                <strong>${nameHtml}${m.channel === 'ghost' ? ' (GHOST)' : ''}</strong>
                <div class="chat-text">
                  ${m.iconId ? `<span class="chat-icon">${quickIconSvg(m.iconId, 15)}</span>` : ''}
                  <span>${escapeHtml(m.text)}</span>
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
