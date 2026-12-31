import { HatId, QuickIconId, QuickPhrase, SUIT_PALETTES, SuitEmblem, VISOR_TINTS, VisorTint } from '../types';

export const QUICK_PHRASES: readonly QuickPhrase[] = [
  { id: 'where', label: 'WHERE?', icon: 'question', text: 'Where was it?' },
  { id: 'sus', label: 'SUS', icon: 'eye', text: 'That looks suspicious.' },
  { id: 'safe', label: 'SAFE', icon: 'shield', text: 'I saw them safe.' },
  { id: 'withme', label: 'WITH ME', icon: 'heart', text: 'They were with me.' },
  { id: 'taskdone', label: 'TASK DONE', icon: 'check', text: 'I finished my tasks.' },
  { id: 'vent', label: 'VENT!', icon: 'alert', text: 'Someone used a vent!' },
  { id: 'skip', label: 'SKIP', icon: 'arrow', text: 'Skip vote for now.' },
  { id: 'who', label: 'CLUES?', icon: 'search', text: 'Any clues?' },
];

export const GHOST_PHRASES: readonly QuickPhrase[] = [
  { id: 'g-tasks', label: 'TASKS', icon: 'check', text: 'Finishing my tasks!' },
  { id: 'g-watch', label: 'WATCHING', icon: 'eye', text: 'Watching the station.' },
  { id: 'g-close', label: 'SO CLOSE', icon: 'alert', text: 'That was close!' },
  { id: 'g-gg', label: 'GOOD PLAY', icon: 'heart', text: 'Nice play!' },
];

export function iconSvg(
  name:
    | 'use'
    | 'report'
    | 'eliminate'
    | 'vent'
    | 'sabotage'
    | 'map'
    | 'settings'
    | 'soundOn'
    | 'soundOff'
    | 'close'
    | 'chat'
    | 'send'
    | 'users'
    | 'play'
    | 'shield'
    | 'check'
    | 'alert'
    | 'bolt'
    | 'refresh'
    | 'back'
    | 'help'
    | 'eye',
  size = 24
): string {
  // Chunky, bold-filled vector silhouettes with crisp contrast for game HUD readability
  const stroke = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  const fill = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" stroke="none" aria-hidden="true"`;

  switch (name) {
    case 'use':
      return `<svg ${fill}><path d="M5 4h14a2.5 2.5 0 0 1 2.5 2.5v11A2.5 2.5 0 0 1 19 20H5a2.5 2.5 0 0 1-2.5-2.5v-11A2.5 2.5 0 0 1 5 4z" fill="currentColor" stroke="#0a0e14" stroke-width="1.6"/><path d="M6.5 7.5h11v3h-11z" fill="#0a0e14" opacity="0.28"/><circle cx="12" cy="14.5" r="3" fill="#ffffff" stroke="#0a0e14" stroke-width="1.4"/></svg>`;
    case 'report':
      return `<svg ${fill}><path d="M3 9.8l12-5.5v15.4L3 14.2z" fill="currentColor" stroke="#0a0e14" stroke-width="1.5" stroke-linejoin="round"/><path d="M15.8 7.6l4.4-1.2a1.1 1.1 0 0 1 1.3 1.1v9a1.1 1.1 0 0 1-1.3 1.1l-4.4-1.2z" fill="currentColor" stroke="#0a0e14" stroke-width="1.4"/><path d="M6.2 14.6l2.4 5.4H6.1l-2-5.4z" fill="currentColor" stroke="#0a0e14" stroke-width="1.3" stroke-linejoin="round"/><path d="M6.2 9.4l7-3v2l-7 2.2z" fill="#ffffff" opacity="0.35"/></svg>`;
    case 'eliminate':
      return `<svg ${fill}><path d="M12 2.2l2.6 5.6 6 .7-4.5 4.2 1.2 6-5.3-3-5.3 3 1.2-6-4.5-4.2 6-.7z" fill="currentColor" stroke="#0a0e14" stroke-width="1.5" stroke-linejoin="round"/><path d="M9.4 9.6l5.2 5.2M14.6 9.6l-5.2 5.2" stroke="#0a0e14" stroke-width="2.4" stroke-linecap="round"/></svg>`;
    case 'vent':
      return `<svg ${fill}><rect x="2.5" y="3.5" width="19" height="17" rx="3" fill="currentColor" stroke="#0a0e14" stroke-width="1.6"/><rect x="5.5" y="6.8" width="13" height="2.4" rx="1" fill="#0a0e14"/><rect x="5.5" y="10.8" width="13" height="2.4" rx="1" fill="#0a0e14"/><rect x="5.5" y="14.8" width="13" height="2.4" rx="1" fill="#0a0e14"/></svg>`;
    case 'sabotage':
    case 'bolt':
      return `<svg ${fill}><path d="M13.8 1.8L3.8 13.5h6.5L8.9 22.2l11.3-12h-6.6l.2-8.4z" fill="currentColor" stroke="#0a0e14" stroke-width="1.5" stroke-linejoin="round"/><path d="M12.6 5.4L6.8 12.2h3.4z" fill="#ffffff" opacity="0.38"/></svg>`;
    case 'map':
      return `<svg ${fill}><path d="M2.5 5.8L8.5 3.5l7 2.6 6-2.3v14.4l-6 2.3-7-2.6-6 2.3V5.8z" fill="currentColor" stroke="#0a0e14" stroke-width="1.4" stroke-linejoin="round"/><path d="M8.5 3.5v14.4M15.5 6.1v14.4" stroke="#0a0e14" stroke-width="1.5"/></svg>`;
    case 'settings':
      return `<svg ${stroke}><circle cx="12" cy="12" r="3.4" fill="currentColor" stroke="none"/><path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1-2 2-.1-.1a1.6 1.6 0 0 0-1.8-.3 1.6 1.6 0 0 0-1 1.5V21h-3v-.2a1.6 1.6 0 0 0-1-1.5 1.6 1.6 0 0 0-1.8.3l-.1.1-2-2 .1-.1a1.6 1.6 0 0 0 .3-1.8 1.6 1.6 0 0 0-1.5-1H3v-3h.2a1.6 1.6 0 0 0 1.5-1 1.6 1.6 0 0 0-.3-1.8l-.1-.1 2-2 .1.1a1.6 1.6 0 0 0 1.8.3H9a1.6 1.6 0 0 0 1-1.5V3h3v.2a1.6 1.6 0 0 0 1 1.5 1.6 1.6 0 0 0 1.8-.3l.1-.1 2 2-.1.1a1.6 1.6 0 0 0-.3 1.8V9a1.6 1.6 0 0 0 1.5 1H21v3h-.2a1.6 1.6 0 0 0-1.4 1z"/></svg>`;
    case 'soundOn':
      return `<svg ${fill}><path d="M11.5 4.2L6.2 8.5H2.8v7h3.4l5.3 4.3V4.2z"/><path d="M14.8 8.3a1.2 1.2 0 0 1 1.7.1 5 5 0 0 1 0 7.2 1.2 1.2 0 1 1-1.7-1.7 2.6 2.6 0 0 0 0-3.8 1.2 1.2 0 0 1 0-1.8zm3.2-3a1.2 1.2 0 0 1 1.7 0 9.4 9.4 0 0 1 0 13.4 1.2 1.2 0 1 1-1.7-1.7 7 7 0 0 0 0-10 1.2 1.2 0 0 1 0-1.7z"/></svg>`;
    case 'soundOff':
      return `<svg ${fill}><path d="M11.5 4.2L6.2 8.5H2.8v7h3.4l5.3 4.3V4.2z"/><path d="M22.2 9.2l-1.7-1.7-2.5 2.5-2.5-2.5-1.7 1.7 2.5 2.5-2.5 2.5 1.7 1.7 2.5-2.5 2.5 2.5 1.7-1.7-2.5-2.5 2.5-2.5z"/></svg>`;
    case 'close':
      return `<svg ${stroke}><path d="M6 6l12 12M18 6L6 18"/></svg>`;
    case 'chat':
      return `<svg ${fill}><path d="M4 4h16a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4V6a2 2 0 0 1 2-2z"/></svg>`;
    case 'send':
      return `<svg ${fill}><path d="M2.5 11.2L21.5 3.5l-6.4 17-3.4-6.8-9.2-2.5z"/></svg>`;
    case 'users':
      return `<svg ${fill}><circle cx="9" cy="7.5" r="3.5"/><path d="M2.5 19.5c0-3.3 2.9-5.8 6.5-5.8s6.5 2.5 6.5 5.8v1h-13v-1z"/><circle cx="17" cy="9" r="2.7"/><path d="M16.5 14.3c2.8.2 5 2 5 4.9v1.3h-4.8v-1c0-1.9-.6-3.7-1.7-5.1.5-.1 1-.1 1.5-.1z"/></svg>`;
    case 'play':
      return `<svg ${fill}><path d="M6.5 3.5l14 8.5-14 8.5z"/></svg>`;
    case 'shield':
      return `<svg ${fill}><path d="M12 2.2l8.5 3.2v6.1c0 5.4-3.7 9.1-8.5 10.6-4.8-1.5-8.5-5.2-8.5-10.6V5.4L12 2.2z"/></svg>`;
    case 'check':
      return `<svg ${stroke}><path d="M4.5 12.5l5 5 10-10.5"/></svg>`;
    case 'alert':
      return `<svg ${fill}><path d="M12 2.5L22 20.5H2L12 2.5zm-1.2 6.8v5h2.4v-5h-2.4zm0 6.5v2.3h2.4v-2.3h-2.4z"/></svg>`;
    case 'refresh':
      return `<svg ${stroke}><path d="M20 11a8 8 0 1 1-2.3-5.7L20 7.5"/><path d="M20 3v4.5h-4.5"/></svg>`;
    case 'back':
      return `<svg ${stroke}><path d="M15 5l-7 7 7 7"/></svg>`;
    case 'help':
      return `<svg ${stroke}><circle cx="12" cy="12" r="9"/><path d="M9.4 9.3a2.6 2.6 0 1 1 4 2.2c-1 .6-1.4 1.1-1.4 2.1"/><circle cx="12" cy="17.2" r="1.2" fill="currentColor" stroke="none"/></svg>`;
    case 'eye':
      return `<svg ${stroke}><path d="M2.2 12s3.8-6.2 9.8-6.2S21.8 12 21.8 12s-3.8 6.2-9.8 6.2S2.2 12 2.2 12z"/><circle cx="12" cy="12" r="2.8" fill="currentColor" stroke="none"/></svg>`;
  }
}

export function quickIconSvg(id: QuickIconId, size = 18): string {
  const attrs = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (id) {
    case 'question':
      return `<svg ${attrs}><circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.8 2.1c-.9.5-1.3 1-1.3 1.9"/><path d="M12 17h.01"/></svg>`;
    case 'check':
      return `<svg ${attrs}><circle cx="12" cy="12" r="9"/><path d="M8 12l3 3 5-6"/></svg>`;
    case 'cross':
      return `<svg ${attrs}><circle cx="12" cy="12" r="9"/><path d="M9 9l6 6M15 9l-6 6"/></svg>`;
    case 'alert':
      return `<svg ${attrs}><path d="M12 3l10 18H2z"/><path d="M12 10v4M12 17h.01"/></svg>`;
    case 'eye':
      return `<svg ${attrs}><path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/></svg>`;
    case 'shield':
      return `<svg ${attrs}><path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/></svg>`;
    case 'arrow':
      return `<svg ${attrs}><path d="M5 12h14M13 6l6 6-6 6"/></svg>`;
    case 'bolt':
      return `<svg ${attrs}><path d="M13 2L4 14h7l-1 8 10-12h-7z"/></svg>`;
    case 'search':
      return `<svg ${attrs}><circle cx="11" cy="11" r="6"/><path d="M16 16l5 5"/></svg>`;
    case 'heart':
      return `<svg ${attrs}><path d="M12 20s-7-4.5-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.5-7 10-7 10z"/></svg>`;
  }
}

function emblemPath(emblem: SuitEmblem, fill: string): string {
  switch (emblem) {
    case 'triangle':
      return `<polygon points="26,29.5 30.5,36.5 21.5,36.5" fill="${fill}"/>`;
    case 'diamond':
      return `<polygon points="26,28.5 30.5,33 26,37.5 21.5,33" fill="${fill}"/>`;
    case 'circle':
      return `<circle cx="26" cy="33" r="3.6" fill="${fill}"/>`;
    case 'square':
      return `<rect x="22.5" y="29.5" width="7" height="7" fill="${fill}"/>`;
    case 'star':
      return `<polygon points="26,28.5 27.5,31.7 30.8,32 28.2,34.2 29,37.5 26,35.6 23,37.5 23.8,34.2 21.2,32 24.5,31.7" fill="${fill}"/>`;
    case 'hexagon':
      return `<polygon points="26,28.5 30,30.8 30,35.2 26,37.5 22,35.2 22,30.8" fill="${fill}"/>`;
    case 'cross':
      return `<path d="M24.5 29h3v2.5H30v3h-2.5V37h-3v-2.5H22v-3h2.5z" fill="${fill}"/>`;
    case 'ring':
      return `<circle cx="26" cy="33" r="3.3" fill="none" stroke="${fill}" stroke-width="2"/>`;
    case 'chevron':
      return `<polyline points="22.5,35 26,30.5 29.5,35" fill="none" stroke="${fill}" stroke-width="2.2" stroke-linecap="round"/>`;
    case 'bars':
      return `<rect x="22.5" y="30.5" width="7" height="1.9" fill="${fill}"/><rect x="22.5" y="34" width="7" height="1.9" fill="${fill}"/>`;
  }
}

export function suitPortraitSvg(
  suitIndex: number,
  size = 44,
  visorTint: VisorTint = 'sky',
  hat: HatId = 'auto'
): string {
  const s = SUIT_PALETTES[suitIndex] ?? SUIT_PALETTES[0];
  const vt = VISOR_TINTS[visorTint] ?? VISOR_TINTS.sky;
  const emblemColor = s.id === 'chalk' ? '#0f172a' : '#f8fafc';
  const activeAcc = hat === 'none' ? '' : hat === 'auto' ? s.accessory : hat;

  let acc = '';
  switch (activeAcc) {
    case 'antenna':
      acc = `<line x1="22" y1="12" x2="22" y2="4" stroke="#0f172a" stroke-width="2.5"/><circle cx="22" cy="4" r="3.2" fill="#fde047" stroke="#0f172a" stroke-width="1.8"/>`;
      break;
    case 'crown':
      acc = `<polygon points="15,13 14,5 19,9 24,3 29,9 34,5 33,13" fill="#facc15" stroke="#0f172a" stroke-width="1.8"/>`;
      break;
    case 'sprout':
      acc = `<line x1="24" y1="12" x2="24" y2="5" stroke="#16a34a" stroke-width="2.5"/><ellipse cx="19" cy="5" rx="4.5" ry="2.5" transform="rotate(-20 19 5)" fill="#4ade80"/><ellipse cx="29" cy="5" rx="4.5" ry="2.5" transform="rotate(20 29 5)" fill="#4ade80"/>`;
      break;
    case 'halo':
      acc = `<ellipse cx="24" cy="6" rx="10" ry="3" fill="none" stroke="#fde047" stroke-width="2.6"/>`;
      break;
    case 'cap':
      acc = `<path d="M13 14a11 10 0 0 1 22 0z" fill="#f8fafc" stroke="#0f172a" stroke-width="1.8"/><rect x="24" y="12" width="14" height="4" rx="1.5" fill="#f8fafc" stroke="#0f172a" stroke-width="1.6"/>`;
      break;
    case 'goggles':
      acc = `<rect x="13" y="9" width="22" height="6" rx="3" fill="#334155" stroke="#0f172a" stroke-width="1.6"/><circle cx="19" cy="12" r="3.6" fill="#38bdf8"/><circle cx="29" cy="12" r="3.6" fill="#38bdf8"/>`;
      break;
    case 'headset':
      acc = `<path d="M10 22a14 14 0 0 1 28 0" fill="none" stroke="#1e293b" stroke-width="3"/><circle cx="10" cy="24" r="4" fill="#14b8a6" stroke="#0f172a" stroke-width="1.6"/>`;
      break;
    case 'band':
      acc = `<rect x="11" y="14" width="26" height="5" fill="${s.highlight}" stroke="#0f172a" stroke-width="1.6"/>`;
      break;
    case 'crest':
      acc = `<polygon points="19,12 24,2 30,12" fill="#38bdf8" stroke="#0f172a" stroke-width="1.8"/>`;
      break;
    case 'beanie':
      acc = `<path d="M12 14a12 10 0 0 1 24 0z" fill="#1e293b" stroke="#0f172a" stroke-width="1.8"/><circle cx="24" cy="4" r="3.2" fill="${s.highlight}"/>`;
      break;
  }

  return `<svg width="${size}" height="${size}" viewBox="0 0 48 54" aria-hidden="true">
    <rect x="3" y="20" width="11" height="22" rx="5" fill="${s.shade}" stroke="#090f1a" stroke-width="2.6"/>
    <rect x="5.5" y="22" width="5.5" height="9" rx="2" fill="${s.body}"/>
    <rect x="7.5" y="34.5" width="3.5" height="3.5" rx="0.8" fill="#38bdf8"/>
    <path d="M10 26C10 8 38 8 38 26L38 40C38 45 34 47 29 47L19 47C14 47 10 45 10 40Z" fill="${s.shade}"/>
    <ellipse cx="26" cy="28" rx="14" ry="18" fill="${s.body}"/>
    <ellipse cx="20" cy="16" rx="7" ry="3.2" transform="rotate(-14 20 16)" fill="${s.highlight}" opacity="0.6"/>
    <rect x="10.5" y="38.5" width="27" height="5" fill="#1e293b"/>
    <rect x="24" y="37.5" width="7" height="7" rx="1" fill="#cbd5e1" stroke="#090f1a" stroke-width="1.6"/>
    <path d="M10 26C10 8 38 8 38 26L38 40C38 45 34 47 29 47L19 47C14 47 10 45 10 40Z" fill="none" stroke="#090f1a" stroke-width="2.8"/>
    <rect x="20" y="17.5" width="21" height="13.5" rx="6.75" fill="#090f1a"/>
    <rect x="22.2" y="19.8" width="16.6" height="9" rx="4.5" fill="${vt.mid}"/>
    <rect x="24.5" y="21.5" width="8" height="2.8" rx="1.4" fill="${vt.top}"/>
    <circle cx="35.5" cy="23.5" r="1.4" fill="#ffffff"/>
    <circle cx="15" cy="35" r="3.8" fill="${s.body}" stroke="#090f1a" stroke-width="2.2"/>
    ${emblemPath(s.emblem, emblemColor)}
    ${acc}
  </svg>`;
}
