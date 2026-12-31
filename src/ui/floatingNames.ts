import { profileIframeHtml } from '../net/free4talk';

export interface FloatingNameLabel {
  key: string;
  f4tId: string;
  screenX: number;
  screenY: number;
  isAllyImp: boolean;
  ghost: boolean;
  suitLabel?: string;
}

interface LabelEntry {
  el: HTMLDivElement;
  sig: string;
}

/**
 * Renders live, sandboxed Free4Talk display-name iframes floating directly above
 * each visible character without leaking PII or reloading iframes per frame.
 */
export class FloatingNamesOverlay {
  private layer: HTMLDivElement;
  private entries = new Map<string, LabelEntry>();
  private seen = new Set<string>();

  constructor(parent: HTMLElement) {
    this.layer = document.createElement('div');
    this.layer.className = 'f4t-name-layer';
    this.layer.setAttribute('aria-hidden', 'true');
    parent.prepend(this.layer);
  }

  sync(labels: readonly FloatingNameLabel[], visible: boolean): void {
    if (!visible || labels.length === 0) {
      if (this.entries.size > 0) {
        for (const entry of this.entries.values()) {
          entry.el.style.display = 'none';
        }
      }
      return;
    }

    this.seen.clear();
    for (let i = 0; i < labels.length; i++) {
      const lbl = labels[i];
      this.seen.add(lbl.key);
      const sig = `${lbl.f4tId}:${lbl.isAllyImp ? 1 : 0}:${lbl.suitLabel ?? ''}`;
      let entry = this.entries.get(lbl.key);
      if (!entry) {
        const el = document.createElement('div');
        el.className = 'f4t-float-tag';
        this.layer.appendChild(el);
        entry = { el, sig: '' };
        this.entries.set(lbl.key, entry);
      }
      if (entry.sig !== sig) {
        entry.sig = sig;
        const iframe = profileIframeHtml('name', lbl.f4tId, {
          width: '108px',
          height: '18px',
          fontSize: '12px',
          fontWeight: '800',
          color: lbl.isAllyImp ? '#ff4d4d' : '#ffffff',
          textAlign: 'center',
          lineHeight: '18px',
        });
        const colorTag = lbl.suitLabel ? `<span class="f4t-suit-tag">[${lbl.suitLabel}]</span>` : '';
        entry.el.innerHTML = `${iframe}${colorTag}`;
      }
      entry.el.style.display = 'flex';
      entry.el.style.opacity = lbl.ghost ? '0.82' : '1';
      entry.el.style.transform = `translate3d(${lbl.screenX.toFixed(1)}px, ${lbl.screenY.toFixed(1)}px, 0) translate(-50%, -100%)`;
    }

    // Hide any player currently occluded by fog, in a vent, or no longer in frame
    for (const [key, entry] of this.entries.entries()) {
      if (!this.seen.has(key)) {
        entry.el.style.display = 'none';
      }
    }
  }

  clear(): void {
    for (const entry of this.entries.values()) {
      entry.el.remove();
    }
    this.entries.clear();
    this.seen.clear();
  }

  destroy(): void {
    this.clear();
    this.layer.remove();
  }
}
