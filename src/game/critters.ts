import { neutralPose, poseCritter } from './critterMotion';
import { SuitAccessory, HatId, SUIT_PALETTES, VISOR_TINTS, VisorTint } from '../types';

// One set of curves for both the live puppets and the small SVG portraits.
const ink = '#19152b',
  milk = '#fff8e8',
  blush = '#ff8c9c',
  mango = '#ffb731';
type Shape = { d: string; fill: string; width: number; path?: Path2D };
type Layer = Shape[];
function add(layer: Layer, d: string, fill = 'none', width = 2.6) {
  layer.push({ d, fill, width });
}
function oval(layer: Layer, x: number, y: number, rx: number, ry: number, color: string, width = 0) {
  add(layer, `M${x - rx} ${y}a${rx} ${ry} 0 1 0 ${2 * rx} 0a${rx} ${ry} 0 1 0 ${-2 * rx} 0Z`, color, width);
}
function makeCritter(index: number) {
  const { body, shade, highlight, id } = SUIT_PALETTES[index];
  const tail: Layer = [],
    paired: Layer = [];
  let rootX = 16,
    rootY = 0;
  const back: Layer = [],
    head: Layer = [],
    face: Layer = [],
    eyes: Layer = [],
    blink: Layer = [],
    out: Layer = [],
    paw: Layer = [];
  const foot: Layer = [],
    spirit: Layer = [];
  const round = 'M-21 0Q-21 -22 0 -22Q21 -22 21 0C21 19 -21 19 -21 0Z';
  let outline = round,
    gap = 9,
    eyeY = -6,
    eyeR = 5.7;
  oval(foot, 0, 0, 7, 5, id === 'gold' ? mango : shade, 2.6);
  add(spirit, 'M-15 5Q-14 21 -25 18Q-10 32 13 13L15 4Z', highlight);
  oval(paw, 0, 0, 5, 6, body, 2.2);
  oval(paw, 1, -2, 2, 1.6, highlight);
  switch (id) {
    case 'coral': // A crab with boxing claws.
      outline = 'M-22 -2Q-22 -17 -12 -17L12 -17Q22 -17 22 -2Q22 12 0 13Q-22 12 -22 -2Z';
      gap = 10;
      eyeY = -12;
      eyeR = 7;
      paw.length = 0;
      add(paw, 'M-4 4Q-10 -3 -4 -10L0 -5L4 -10Q11 -1 4 5Q0 8 -4 4Z', body);
      add(paw, 'M-5 0L-4 2', 'none', 1.5);
      add(face, 'M-6 -2Q0 1 6 -2Q4 10 -5 4Z', ink, 1.7);
      oval(face, 1, 3, 3.5, 2, blush);
      break;
    case 'cobalt': // Shark
      add(tail, 'M-16 10Q-31 10 -30 -9L-24 -4L-19 -11Z', body);
      add(back, 'M-10 -17Q-12 -26 -17 -31Q-2 -30 4 -18Z', body);
      add(face, 'M-16 0Q0 -5 16 0Q12 11 0 10Q-12 11 -16 0Z', milk, 0);
      add(face, 'M-10 0Q0 5 10 0Q1 13 -10 0Z', ink, 1.6);
      add(face, 'M-7 1L-4 5L-2 2M2 2L5 5L7 1', milk, 0);
      break;
    case 'mint': // Frog
      outline =
        'M-21 -1Q-24 -8 -18 -13C-19 -25 -7 -27 -2 -19L2 -19C8 -27 20 -24 18 -13Q25 -5 20 5C14 17 -18 17 -21 -1Z';
      gap = 10;
      eyeY = -12;
      eyeR = 6.8;
      add(face, 'M-12 -1Q-2 4 11 -1', 'none', 2);
      add(face, 'M1 2L9 0Q10 9 5 9Q1 9 1 2Z', '#ff7190', 1.6);
      break;
    case 'gold': // Duckling
      add(tail, 'M-15 10Q-27 10 -27 -5Q-22 -2 -16 -5Z', body);
      add(face, 'M-10 1Q-8 -2 -2 -2Q4 -2 10 1Q9 7 0 7Q-10 6 -10 1Z', '#ff812b', 2);
      add(face, 'M-8 2Q0 4 8 2', 'none', 1.6);
      gap = 10;
      eyeR = 4.6;
      break;
    case 'violet': // Bat
      rootX = 19;
      add(paired, 'M14 -4Q24 -12 32 -6Q26 -5 29 4Q23 1 22 10L12 6Z', shade, 2.2);
      add(paired, 'M18 -2Q23 -6 27 -5Q22 -3 21 2Z', highlight, 0);
      outline = 'M-19 -7L-21 -26L-9 -19Q0 -22 9 -19L21 -26L19 -7C28 21 -28 21 -19 -7Z';
      add(face, 'M-9 0Q0 4 9 0L4 7H-4Z', ink, 1.5);
      add(face, 'M-8 0L-5 6L-3 1M3 1L5 6L8 0', milk, 0);
      break;
    case 'cyan': // Axolotl
      rootY = -6;
      for (const y of [-15, -6, 3]) oval(paired, y === -6 ? 25 : 22, y, 6, 4, blush, 2.2);
      add(face, 'M-6 0Q-4 5 0 1Q4 5 6 0', 'none', 2.2);
      break;
    case 'orange': // Fox
      add(tail, 'M-12 12Q-31 16 -31 -10Q-16 -8 -12 12Z', body);
      add(tail, 'M-29 -8Q-24 -7 -22 -4L-26 -4L-25 0L-29 -1Z', milk, 0);
      outline = 'M-19 -9L-19 -28Q-11 -25 -7 -20Q0 -22 7 -20Q11 -25 19 -28L19 -9L23 1Q2 25 -23 1Z';
      add(face, 'M-19 -2Q-8 -3 0 3Q8 -3 19 -2Q14 9 0 11Q-14 9 -19 -2Z', milk, 0);
      oval(face, 0, 1, 4, 2.6, ink);
      add(face, 'M-5 5Q0 7 0 2Q0 7 5 5', 'none', 1.8);
      break;
    case 'rose': // Piglet
      rootY = -13;
      add(paired, 'M9 -17Q25 -31 24 -14L21 -6Z', body);
      oval(face, 0, 2, 9, 6, '#ffbbcc', 2);
      oval(face, -3, 2, 1.5, 2.5, ink);
      oval(face, 3, 2, 1.5, 2.5, ink);
      gap = 11;
      eyeR = 4.7;
      break;
    case 'chalk': // Rabbit
      rootX = 12;
      rootY = -16;
      oval(paired, 12, -23, 6, 12, body, 2.5);
      oval(paired, 12, -24, 2.6, 7, blush);
      add(face, 'M-3 2H3V8H-3Z', milk, 1.5);
      add(face, 'M-6 0Q-4 5 0 1Q4 5 6 0', 'none', 2);
      oval(face, 0, 0, 2.4, 1.7, blush);
      break;
    case 'lime': // Dinosaur
      add(back, 'M-15 10L-29 5L-23 -2L-29 -10L-20 -12L-21 -22L-9 -18Z', mango);
      oval(face, 0, 2, 12, 7, highlight, 1.8);
      oval(face, -4, 0, 1.3, 1.8, ink);
      oval(face, 4, 0, 1.3, 1.8, ink);
      add(face, 'M-7 4Q0 7 8 4', 'none', 1.6);
      break;
  }
  add(head, outline, body, 3);
  add(head, 'M-18 3Q-10 11 9 9Q-7 15 -16 7Z', shade, 0);
  oval(head, -5, -16, 4, 1.6, highlight);
  for (const side of [-1, 1]) {
    const x = gap * side;
    oval(head, side * 15, eyeY + 7, 3.2, 2, blush);
    if (id === 'gold' || (id === 'orange' && side === 1)) {
      add(eyes, `M${x - 4} ${eyeY + 1}q4 -6 8 0`, 'none', 3.2);
    } else if (id === 'cyan' || id === 'chalk') {
      oval(eyes, x, eyeY, 4.4, 5.6, ink);
      oval(eyes, x + 1, eyeY - 2, 1.6, 1.6, milk);
      oval(eyes, x - 1, eyeY + 2, 0.9, 0.9, highlight);
    } else {
      const pupil = x + (id === 'coral' ? -side * 1.8 : 1);
      oval(eyes, x, eyeY, eyeR, eyeR + 0.6, '#fff', 2.1);
      oval(eyes, pupil, eyeY + 0.4, eyeR * 0.62, eyeR * 0.76, ink);
      oval(eyes, pupil + 0.8, eyeY - 1.5, 1.3, 1.3, '#fff');
    }
    add(blink, `M${x - 4} ${eyeY}q4 -4 8 0`, 'none', 2.6);
    add(out, `M${x - 3} ${eyeY - 3}l6 6m-6 0l6 -6`, 'none', 2.8);
  }
  return {
    id,
    pose: neutralPose(),
    paired,
    tail,
    rootX,
    rootY,
    back,
    head,
    eyes,
    blink,
    out,
    face,
    paw,
    foot,
    spirit,
  };
}

const cast = SUIT_PALETTES.map((_, index) => makeCritter(index));
function makeHat(hat: HatId | SuitAccessory) {
  const h: Layer = [];
  switch (hat) {
    case 'antenna':
      add(h, 'M0 -18L-4 -30');
      oval(h, -4, -31, 4, 4, mango, 2);
      break;
    case 'sprout':
      add(h, 'M0 -18V-26M0 -24Q-13 -22 -11 -31Q-3 -32 0 -24Q4 -34 12 -30Q12 -22 0 -24Z', '#83eb60', 2);
      break;
    case 'cap':
      add(h, 'M-12 -18Q-10 -34 8 -27L12 -22L18 -20L18 -17Z', milk, 2.2);
      break;
    case 'halo':
      oval(h, 0, -28, 11, 4, mango, 2);
      oval(h, 0, -28, 7, 1.6, ink);
      break;
    case 'crown':
      add(h, 'M-10 -18L-12 -29L-5 -24L0 -32L5 -24L12 -29L10 -18Z', '#ffda43', 2.2);
      oval(h, 0, -23, 2, 2, '#f43f5e');
      break;
    case 'star':
      add(h, 'M0 -36L3 -29L11 -28L5 -23L7 -16L0 -20L-7 -16L-5 -23L-11 -28L-3 -29Z', '#ffda43', 2);
      break;
    case 'orbit':
      oval(h, 0, -27, 13, 5, '#80d8ff', 2);
      oval(h, 0, -27, 7, 7, '#6d69d7', 2);
      oval(h, 9, -30, 3, 3, '#ffda43', 1.5);
      break;
    case 'captain':
      add(h, 'M-14 -18L-11 -30Q0 -35 11 -30L14 -18Z', '#e7f4f6', 2.2);
      add(h, 'M-14 -20Q0 -24 14 -20L15 -16Q0 -19 -15 -16Z', '#31537c', 2);
      add(h, 'M0 -29L2 -25L6 -25L3 -22L4 -19L0 -21L-4 -19L-3 -22L-6 -25L-2 -25Z', '#ffda43', 1);
      break;
    case 'band':
      add(h, 'M-15 -19Q0 -24 15 -19L15 -15Q0 -19 -15 -15Z', milk, 2);
      break;
    case 'goggles':
      for (const side of [-1, 1]) oval(h, side * 6, -20, 6, 4.5, '#7ddaff', 2.6);
      break;
    case 'headset':
      add(h, 'M-21 -7C-21 -30 21 -30 21 -7');
      for (const side of [-1, 1]) oval(h, side * 21, -6, 4, 7, mango, 2.2);
      break;
    case 'crest':
      add(h, 'M-7 -20L-4 -31L0 -27L6 -33L7 -20Z', '#36b9ef', 2);
      break;
    case 'beanie':
      add(h, 'M-14 -16Q-12 -33 7 -29L14 -17Z', '#393554');
      oval(h, 0, -31, 4, 4, milk, 2);
      add(h, 'M-14 -16Q0 -21 14 -16', 'none', 4);
      break;
  }
  return h;
}
const hats = new Map<HatId | SuitAccessory, Layer>();
function accessory(index: number, hat: HatId) {
  const key = hat === 'auto' ? (SUIT_PALETTES[index] ?? SUIT_PALETTES[0]).accessory : hat;
  if (!hats.has(key)) hats.set(key, makeHat(key));
  return hats.get(key)!;
}

function scarf(tint: VisorTint) {
  const color = VISOR_TINTS[tint] ?? VISOR_TINTS.sky;
  const layer: Layer = [];
  add(layer, 'M-10 11L-18 18L-9 20L-4 14Z', color.deep, 2);
  add(layer, 'M-15 9Q0 14 15 9L14 15Q0 20 -14 15Z', color.mid, 2.2);
  add(layer, 'M-9 12L-5 13', 'none', 1.4);
  return layer;
}
const scarves = new Map(Object.keys(VISOR_TINTS).map((k) => [k, scarf(k as VisorTint)]));

function svg(layer: Layer) {
  return layer
    .map(
      ({ d, fill, width }) =>
        `<path d="${d}" fill="${fill}" stroke="${width ? ink : 'none'}" stroke-width="${width}"/>`,
    )
    .join('');
}

export function suitPortraitSvg(index: number, size = 44, tint: VisorTint = 'sky', hat: HatId = 'auto') {
  const a = cast[index] ?? cast[0];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-33 -37 66 63" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    ${svg(a.back)}${svg(a.tail)}${svg(a.paired)}<g transform="scale(-1 1)">${svg(a.paired)}</g>
    <g transform="translate(-9 18)">${svg(a.foot)}</g><g transform="translate(9 18)">${svg(a.foot)}</g>
    ${svg(a.head)}${svg(scarves.get(tint) ?? scarves.get('sky')!)}${svg(a.eyes)}${svg(a.face)}
    <g transform="translate(-18 9)">${svg(a.paw)}</g><g transform="translate(18 9)">${svg(a.paw)}</g>
    ${svg(accessory(index, hat))}</svg>`;
}

function paint(ctx: CanvasRenderingContext2D, layer: Layer) {
  for (const s of layer) {
    const path = (s.path ??= new Path2D(s.d));
    if (s.fill !== 'none') {
      ctx.fillStyle = s.fill;
      ctx.fill(path);
    }
    if (s.width) {
      ctx.lineWidth = s.width;
      ctx.strokeStyle = ink;
      ctx.stroke(path);
    }
  }
}

const boneLayer: Layer = (() => {
  const l: Layer = [];
  // Vertical cartoon bone protruding cleanly out of the severed lower torso
  add(
    l,
    'M-4.6 1.5L-4.2 -13.5C-7.8 -14.2 -9 -19.2 -4.8 -20.8C-2.5 -21.7 -0.8 -20.2 0 -18.8C0.8 -20.2 2.5 -21.7 4.8 -20.8C9 -19.2 7.8 -14.2 4.2 -13.5L4.6 1.5Z',
    milk,
    2.4
  );
  // Subtle bone highlight streak for comic pop
  add(l, 'M-1.8 -3L-1.7 -15.2', '#dbe4ee', 1.6);
  return l;
})();

const halfStumpCache = new Map<number, { body: Layer; meat: Layer }>();

function getHalfStump(index: number): { body: Layer; meat: Layer } {
  const key = SUIT_PALETTES[index] ? index : 0;
  let cached = halfStumpCache.get(key);
  if (cached) return cached;
  const { body, shade, highlight } = SUIT_PALETTES[key];
  const bodyLayer: Layer = [];
  // Stubby rounded lower torso matching the critter's exact suit palette
  add(bodyLayer, 'M-18.5 1L18.5 1C20.5 14 14 19 0 19C-14 19 -20.5 14 -18.5 1Z', body, 2.7);
  // Lower shading crescent for 3/4 volume
  add(bodyLayer, 'M-16.5 9C-10 15.5 10 15.5 16.5 9C15.5 15 9.5 18 0 18C-9.5 18 -15.5 15 -16.5 9Z', shade, 0);
  // Small specular shine patch on left flank
  add(bodyLayer, 'M-12 5.5Q-9.5 7.5 -9.5 11.5', highlight, 0);

  const meatLayer: Layer = [];
  // Flat severed cross-section face with deep crimson core and thick ink rim
  oval(meatLayer, 0, 1, 18.2, 6.8, '#7f1d1d', 2.5);
  oval(meatLayer, 0, 0.8, 14.2, 4.6, '#b91c1c', 0);
  // Inner rim shadow right around bone socket
  oval(meatLayer, 0, 0.8, 6.2, 2.3, '#5c0f14', 0);

  cached = { body: bodyLayer, meat: meatLayer };
  halfStumpCache.set(key, cached);
  return cached;
}

/** Iconic severed lower-half critter with protruding vertical bone (world Canvas 2D). */
export function drawHalfCritter(ctx: CanvasRenderingContext2D, index: number, dir = 1): void {
  const a = cast[index] ?? cast[0];
  const stump = getHalfStump(index);
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.scale(dir, 1);
  if (a.tail.length) {
    ctx.save();
    ctx.translate(0, 6);
    ctx.scale(0.85, 0.85);
    paint(ctx, a.tail);
    ctx.restore();
  }
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(8.5 * side, 17);
    paint(ctx, a.foot);
    ctx.restore();
  }
  paint(ctx, stump.body);
  paint(ctx, stump.meat);
  ctx.save();
  ctx.translate(0, 0.5);
  ctx.rotate(-0.07);
  paint(ctx, boneLayer);
  ctx.restore();
  ctx.restore();
}

/** SVG version of the severed lower-half critter + bone for the victim kill cut-in. */
export function suitHalfSvg(index: number, size = 64): string {
  const a = cast[index] ?? cast[0];
  const stump = getHalfStump(index);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="-33 -30 66 56" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    ${a.tail.length ? `<g transform="translate(0 6) scale(0.85)">${svg(a.tail)}</g>` : ''}
    <g transform="translate(-8.5 17)">${svg(a.foot)}</g><g transform="translate(8.5 17)">${svg(a.foot)}</g>
    ${svg(stump.body)}${svg(stump.meat)}
    <g transform="translate(0 0.5) rotate(-4)">${svg(boneLayer)}</g></svg>`;
}

export function drawCritter(
  ctx: CanvasRenderingContext2D,
  index: number,
  dir: number,
  phase: number,
  floating: boolean,
  tint: VisorTint,
  hat: HatId = 'auto',
  time = 0,
  down = false,
  movement = phase === 0 ? 0 : 1,
) {
  const a = cast[index] ?? cast[0];
  // A scratch pose per species, sampled from the game clock without independent timers.
  const p = a.pose;
  poseCritter(p, a.id, index, phase, floating ? 0 : movement, time, down || !time);
  ctx.save();
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.scale(dir, 1);
  if (floating) paint(ctx, a.spirit);
  else if (!down) {
    for (const side of [-1, 1]) {
      const step = p.step * side;
      // Keep the supporting foot planted for shallow bobs and attached on larger bounds.
      const air = Math.max(0, p.lift - (p.tuck > 0 ? 0 : 1.5));
      ctx.save();
      ctx.translate((9 + p.spread) * side + step * p.reach, 18 - air - p.tuck - Math.max(0, step) * p.knee);
      ctx.rotate(step * 0.38 + p.spread * side * 0.08);
      paint(ctx, a.foot);
      ctx.restore();
    }
  }

  ctx.translate(p.sway, -p.lift + p.squash * 12);
  ctx.rotate(p.roll);
  ctx.scale(1 + p.squash * 0.6, 1 - p.squash);
  paint(ctx, a.back);
  if (a.tail.length) {
    ctx.save();
    ctx.translate(-16, 6);
    ctx.rotate(p.tail);
    ctx.translate(16, -6);
    paint(ctx, a.tail);
    ctx.restore();
  }
  if (a.paired.length) {
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side, 1);
      ctx.translate(a.rootX, a.rootY);
      if (a.id === 'violet') ctx.scale(1 + movement * 0.32, 1);
      ctx.rotate(p.fan + side * p.twitch);
      ctx.translate(-a.rootX, -a.rootY);
      paint(ctx, a.paired);
      ctx.restore();
    }
  }
  paint(ctx, a.head);
  if (!down) paint(ctx, scarves.get(tint) ?? scarves.get('sky')!);
  ctx.save();
  ctx.translate(down ? 0 : 1.5 + p.gaze, p.nod);
  paint(ctx, down ? a.out : p.shut ? a.blink : a.eyes);
  ctx.scale(1 + p.mouth * 0.15, 1 + p.mouth);
  paint(ctx, a.face);
  ctx.restore();
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate((18 + p.arms) * side, down ? 1 : 9 - p.raise + side * p.swing);
    ctx.rotate(side * (0.4 + p.wave) + p.step * 0.5);
    paint(ctx, a.paw);
    ctx.restore();
  }
  if (!down) {
    ctx.translate(0, -Math.max(0, p.lift) * 0.16);
    ctx.rotate(-p.step * 0.12);
    paint(ctx, accessory(index, hat));
  }
  ctx.restore();
}
