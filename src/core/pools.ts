export interface PooledParticle {
  active: boolean;
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  life: number;
  maxLife: number;
  color: string;
  kind: 'spark' | 'ring' | 'dust' | 'steam' | 'ghost' | 'shockwave';
}

export interface PooledFootprint {
  active: boolean;
  x: number;
  y: number;
  angle: number;
  life: number;
  maxLife: number;
  color: string;
}

export interface PooledCallout {
  active: boolean;
  x: number;
  y: number;
  vy: number;
  life: number;
  maxLife: number;
  text: string;
  color: string;
}

/**
 * Fixed-capacity object pools so particles, steam, ghost trails, footprints,
 * and floating callouts generate zero GC churn across 24+ continuous hours.
 */
export class EffectsPool {
  readonly particles: PooledParticle[];
  readonly footprints: PooledFootprint[];
  readonly callouts: PooledCallout[];
  private pCursor = 0;
  private fCursor = 0;
  private cCursor = 0;

  constructor(particleCap = 360, footprintCap = 180, calloutCap = 28) {
    this.particles = Array.from({ length: particleCap }, () => ({
      active: false,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      size: 3,
      life: 0,
      maxLife: 1,
      color: '#ffffff',
      kind: 'spark' as const,
    }));
    this.footprints = Array.from({ length: footprintCap }, () => ({
      active: false,
      x: 0,
      y: 0,
      angle: 0,
      life: 0,
      maxLife: 1,
      color: '#0f172a',
    }));
    this.callouts = Array.from({ length: calloutCap }, () => ({
      active: false,
      x: 0,
      y: 0,
      vy: -24,
      life: 0,
      maxLife: 1,
      text: '',
      color: '#ffffff',
    }));
  }

  spawnParticle(
    x: number,
    y: number,
    vx: number,
    vy: number,
    size: number,
    maxLife: number,
    color: string,
    kind: PooledParticle['kind'] = 'spark'
  ): void {
    const cap = this.particles.length;
    const p = this.particles[this.pCursor];
    this.pCursor = (this.pCursor + 1) % cap;
    p.active = true;
    p.x = x;
    p.y = y;
    p.vx = vx;
    p.vy = vy;
    p.size = size;
    p.life = maxLife;
    p.maxLife = maxLife;
    p.color = color;
    p.kind = kind;
  }

  spawnBurst(x: number, y: number, color: string, count = 14, speed = 135): void {
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.45;
      const spd = speed * (0.45 + Math.random() * 0.75);
      this.spawnParticle(
        x,
        y,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd,
        2.5 + Math.random() * 3.5,
        0.35 + Math.random() * 0.3,
        color,
        'spark'
      );
    }
    this.spawnParticle(x, y, 0, 0, 14, 0.45, color, 'ring');
  }

  spawnShockwave(x: number, y: number, color: string): void {
    this.spawnParticle(x, y, 0, 0, 18, 0.55, color, 'shockwave');
    this.spawnParticle(x, y, 0, 0, 8, 0.38, '#f8fafc', 'ring');
  }

  spawnSteam(x: number, y: number, count = 8): void {
    for (let i = 0; i < count; i++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 28 + Math.random() * 52;
      this.spawnParticle(
        x + (Math.random() - 0.5) * 18,
        y + (Math.random() - 0.5) * 10,
        Math.cos(ang) * spd,
        Math.sin(ang) * spd - 16,
        7 + Math.random() * 6,
        0.48 + Math.random() * 0.3,
        'rgba(226, 232, 240, 0.7)',
        'steam'
      );
    }
  }

  spawnDust(x: number, y: number, vx: number, vy: number): void {
    for (let i = 0; i < 4; i++) {
      this.spawnParticle(
        x + (Math.random() - 0.5) * 10,
        y + 16,
        -vx * 0.14 + (Math.random() - 0.5) * 32,
        -vy * 0.14 + (Math.random() - 0.5) * 20,
        4 + Math.random() * 3.5,
        0.34 + Math.random() * 0.2,
        'rgba(203, 213, 225, 0.5)',
        'dust'
      );
    }
  }

  spawnGhostTrail(x: number, y: number, color: string): void {
    this.spawnParticle(
      x + (Math.random() - 0.5) * 12,
      y + 12,
      (Math.random() - 0.5) * 14,
      10 + Math.random() * 14,
      5 + Math.random() * 4,
      0.55,
      color,
      'ghost'
    );
  }

  spawnFootprint(x: number, y: number, angle: number, color: string): void {
    const cap = this.footprints.length;
    const f = this.footprints[this.fCursor];
    this.fCursor = (this.fCursor + 1) % cap;
    f.active = true;
    f.x = x;
    f.y = y;
    f.angle = angle;
    f.life = 2.8;
    f.maxLife = 2.8;
    f.color = color;
  }

  spawnCallout(x: number, y: number, text: string, color: string, maxLife = 1.3): void {
    const cap = this.callouts.length;
    const c = this.callouts[this.cCursor];
    this.cCursor = (this.cCursor + 1) % cap;
    c.active = true;
    c.x = x;
    c.y = y;
    c.vy = -34;
    c.life = maxLife;
    c.maxLife = maxLife;
    c.text = text;
    c.color = color;
  }

  update(dt: number): void {
    for (let i = 0; i < this.particles.length; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.life -= dt;
      if (p.life <= 0) {
        p.active = false;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === 'spark' || p.kind === 'dust' || p.kind === 'steam') {
        p.vx *= 0.92;
        p.vy *= 0.92;
      }
    }
    for (let i = 0; i < this.footprints.length; i++) {
      const f = this.footprints[i];
      if (!f.active) continue;
      f.life -= dt;
      if (f.life <= 0) f.active = false;
    }
    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      if (!c.active) continue;
      c.life -= dt;
      if (c.life <= 0) {
        c.active = false;
        continue;
      }
      c.y += c.vy * dt;
      c.vy *= 0.94;
    }
  }

  clear(): void {
    for (let i = 0; i < this.particles.length; i++) this.particles[i].active = false;
    for (let i = 0; i < this.footprints.length; i++) this.footprints[i].active = false;
    for (let i = 0; i < this.callouts.length; i++) this.callouts[i].active = false;
    this.pCursor = 0;
    this.fCursor = 0;
    this.cCursor = 0;
  }
}
