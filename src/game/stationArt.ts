import { ROOMS } from './mapData';
import type { RoomDef, MiniTaskKind } from '../types';

type Pen = CanvasRenderingContext2D;
const ink = '#101925';
const decks: Record<string, [string, string, number, number]> = {
  atrium: ['#8698a9', '#a3dbff', 8, 7],
  engine: ['#696c7e', '#ff9f60', 6, 4],
  bridge: ['#547a91', '#77d8ff', 6, 5],
  medbay: ['#d1e4e5', '#13988f', 9, 8],
  lab: ['#588378', '#96f1ad', 7, 5],
  power: ['#746859', '#ffd171', 6, 5],
  reactor: ['#615775', '#ccb4ff', 6, 4],
  cargo: ['#81746a', '#ffbd75', 7, 4],
};

function box(c: Pen, x: number, y: number, w: number, h: number, r: number, color: string) {
  c.fillStyle = color;
  c.beginPath();
  c.roundRect(x, y, w, h, r);
  c.fill();
}

function ring(c: Pen, x: number, y: number, r: number, width: number, color: string) {
  c.strokeStyle = color;
  c.lineWidth = width;
  c.beginPath();
  c.arc(x, y, r, 0, Math.PI * 2);
  c.stroke();
}

// Continuous plating across corridor intersections. Only actual wall edges get rails.
export function paintPassage(c: Pen, x: number, y: number, w: number, h: number) {
  c.save();
  c.beginPath();
  c.rect(x, y, w, h);
  c.clip();
  c.fillStyle = '#a2afbb';
  c.fillRect(x, y, w, h);
  for (let i = Math.floor(x / 80) * 80; i < x + w; i += 80) {
    for (let j = Math.floor(y / 80) * 80; j < y + h; j += 80) {
      box(c, i + 1, j + 1, 78, 78, 5, '#8999a9');
      box(c, i + 2, j + 3, 76, 75, 4, '#92a2b1');
      c.fillStyle = '#798a99';
      c.fillRect(i + 35, j + 4, 10, 2);
      c.fillRect(i + 35, j + 74, 10, 2);
    }
  }
  c.restore();
}

export function paintDeck(c: Pen, room: RoomDef) {
  const { x, y, w, h } = room.rect;
  const [base, accent, nx, ny] = decks[room.id];
  c.save();
  c.translate(x, y);
  c.fillStyle = base;
  c.fillRect(0, 0, w, h);
  for (let i = 0; i < nx; i++)
    for (let j = 0; j < ny; j++) {
      const l = Math.round((i * w) / nx),
        top = Math.round((j * h) / ny);
      const width = Math.round(((i + 1) * w) / nx) - l,
        height = Math.round(((j + 1) * h) / ny) - top;
      box(c, l, top, width, height, 4, '#11213933');
      box(c, l + 1, top + 1, width - 2, height - 2, 3, base);
      c.fillStyle = '#ffffff27';
      c.fillRect(l + 4, top + 1, width - 8, 2);
      if ((i + j) % 2) box(c, l + 1, top + 1, width - 2, height - 2, 3, '#1521370a');
      if (room.id === 'engine' || room.id === 'power') {
        c.fillStyle = '#28233559';
        for (let k = 0; k < 3; k++) c.fillRect(l + 8 + k * 5, top + 8, 3, 8);
      }
    }
  c.strokeStyle = accent;
  c.globalAlpha = 0.52;
  c.lineWidth = 5;
  c.beginPath();
  c.roundRect(18, 18, w - 36, h - 36, 22);
  c.stroke();
  c.globalAlpha = 1;
  switch (room.id) {
    case 'atrium':
      c.translate(340, 300);
      ring(c, 0, 0, 137, 31, '#324d6685');
      ring(c, 0, 0, 152, 3, '#d3edf7aa');
      ring(c, 0, 0, 119, 3, '#324d66');
      for (let i = 0; i < 16; i++) {
        c.rotate(Math.PI / 8);
        c.fillStyle = i % 4 ? '#b2cddb' : '#f2ce85';
        c.fillRect(-2, 126, 4, 17);
      }
      break;
    case 'medbay':
      c.fillStyle = '#13988f48';
      c.fillRect(226, 166, 28, 88);
      c.fillRect(196, 196, 88, 28);
      break;
    case 'lab':
      c.translate(w / 2, h / 2);
      c.strokeStyle = '#b5f4ce50';
      c.lineWidth = 4;
      for (let i = 0; i < 3; i++) {
        c.rotate(Math.PI / 3);
        c.beginPath();
        c.ellipse(0, 0, 60, 23, 0, 0, Math.PI * 2);
        c.stroke();
      }
      ring(c, 0, 0, 6, 8, '#b5f4ce55');
      break;
    case 'reactor':
      ring(c, 268, 163, 91, 20, '#30294075');
      ring(c, 268, 163, 83, 3, '#ad9acd');
      break;
    case 'cargo':
      c.setLineDash([18, 9]);
      c.strokeStyle = '#f6cc81bd';
      c.strokeRect(30, 32, 120, 111);
      c.strokeRect(390, 179, 150, 117);
      break;
    case 'engine':
      c.fillStyle = '#302d3b';
      c.fillRect(0, 0, 21, h);
      c.fillStyle = '#efb359';
      for (let j = 0; j < h - 20; j += 28) {
        c.beginPath();
        c.moveTo(1, j);
        c.lineTo(21, j + 10);
        c.lineTo(21, j + 23);
        c.lineTo(1, j + 13);
        c.fill();
      }
      break;
    case 'bridge':
      c.setLineDash([3, 9]);
      ring(c, 260, 180, 112, 5, '#bcf1ff66');
      break;
  }
  c.restore();
}

// The sign sits on the approach side, where it is visible before turning.
export function paintRoomNames(c: Pen) {
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const room of ROOMS) {
    const { x, y } = room.labelPos;
    c.font = '900 21px system-ui';
    c.fillStyle = room.id === 'medbay' ? '#38787b' : '#f0f7faaf';
    c.fillText(room.name, room.id === 'engine' ? x - 26 : x, y + 5);
  }
  c.restore();
}

export function paintWayfinding(c: Pen, from: string) {
  c.save();
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  function sign(roomId: string, x: number, y: number, dir: 'up' | 'down' | 'left' | 'right') {
    const room = ROOMS.find((r) => r.id === roomId)!;
    const color = roomId === 'medbay' ? '#71eee4' : decks[roomId][1];
    c.font = '850 13px system-ui';
    const w = Math.ceil(c.measureText(room.name).width) + 34;
    const left = dir === 'left' || dir === 'up';
    box(c, x - w / 2, y - 12, w, 24, 6, '#19293be8');
    c.fillStyle = color;
    c.fillText(room.name, x + (left ? 9 : -9), y + 0.5);
    c.save();
    c.translate(x + (left ? -1 : 1) * (w / 2 - 13), y);
    c.rotate({ right: 0, left: Math.PI, up: -Math.PI / 2, down: Math.PI / 2 }[dir]);
    c.beginPath();
    c.moveTo(-4, -6);
    c.lineTo(4, 0);
    c.lineTo(-4, 6);
    c.fill();
    c.restore();
  }
  function passage(a: string, b: string, x: number, y: number, vertical = false) {
    const reverse = from === b;
    sign(reverse ? a : b, x, y, vertical ? (reverse ? 'up' : 'down') : (reverse ? 'left' : 'right'));
  }
  passage('medbay', 'atrium', 766, 748);
  passage('atrium', 'lab', 1620, 748);
  passage('atrium', 'reactor', 1200, 1016, true);
  passage('medbay', 'power', 440, 958, true);
  passage('engine', 'medbay', 440, 447, true);
  passage('bridge', 'lab', 1940, 509, true);
  passage('lab', 'cargo', 1940, 1016, true);
  passage('power', 'reactor', 783, 1270);
  passage('reactor', 'cargo', 1490, 1270);
  sign('engine', 805, 225, 'left');
  sign('bridge', 1580, 225, 'right');
  sign('atrium', 960, 253, 'down');
  sign('atrium', 1440, 253, 'down');
  if (from === 'atrium') {
    sign('engine', 960, 371, 'up');
    sign('bridge', 1440, 371, 'up');
  }
  c.restore();
}

// A low orbital horizon behind pressure glass.
export function paintViewport(c: Pen, x: number, y: number, w: number) {
  c.save();
  box(c, x - 5, y - 4, w + 10, 39, 8, ink);
  box(c, x, y, w, 30, 5, '#102340');
  c.clip();
  for (let i = 0; i < w / 9; i++) {
    c.fillStyle = i % 3 ? '#9cb8e0' : '#ffffff';
    c.fillRect(x + ((i * 97) % w), y + ((i * 13) % 28), 1.7, 1.7);
  }
  const cx = x + w * 0.63;
  for (const [i, color] of ['#c6f8ff', '#67c6ef', '#3778c1', '#234d89'].entries()) {
    c.fillStyle = color;
    c.beginPath();
    c.arc(cx, y + 421 + i * i * 1.6, 410, 0, Math.PI * 2);
    c.fill();
  }
  for (let i = 1; i < 4; i++) {
    const sx = x + (w * i) / 4;
    c.fillStyle = ink;
    c.fillRect(sx - 4, y, 8, 30);
    c.fillStyle = '#728494';
    c.fillRect(sx - 2, y, 3, 30);
  }
  c.restore();
}

const glyphs: Record<MiniTaskKind, string> = {
  wires: 'M-10 -5 H-4 L4 5 H10 M-10 5 H-5 M5 -5 H10',
  switches: 'M-8 -5 V5 M0 -5 V5 M8 -5 V5 M-10 -2 H-6 M-2 3 H2 M6 -3 H10',
  keycard: 'M-9 -6 H9 V6 H-9 Z M-9 -2 H9 M-5 2 H-2',
  dial: 'M-8 5 A9 9 0 1 1 8 5 M0 3 L5 -3',
  debris: 'M-8 -4 H8 M-5 -4 L-4 6 H4 L5 -4 M-2 -7 H2',
  signal: 'M-11 0 H-6 L-3 -6 L2 6 L5 0 H11',
  fuel: 'M0 -7 Q-11 5 0 7 Q11 5 0 -7 Z',
  sequence: 'M-8 -4 H-6 M-1 -4 H1 M6 -4 H8 M-8 3 H-6 M-1 3 H1 M6 3 H8',
  centrifuge: 'M-5 0 A5 5 0 1 1 5 0 A5 5 0 1 1 -5 0 M0 -5 V-8 M4 3 L8 6 M-4 3 L-8 6',
  meteors: 'M0 -7 L8 -4 Q8 4 0 7 Q-8 4 -8 -4 Z',
};
const paths = new Map<MiniTaskKind, Path2D>();
export function paintGlyph(c: Pen, kind: MiniTaskKind, color: string) {
  if (!paths.has(kind)) paths.set(kind, new Path2D(glyphs[kind]));
  c.strokeStyle = color;
  c.lineWidth = 2;
  c.lineJoin = c.lineCap = 'round';
  c.stroke(paths.get(kind)!);
}

// Details are attached to the existing collision footprints.
export function paintInstrument(c: Pen, w: number, h: number, color: string, helm: boolean, t: number) {
  const screenW = w - 56;
  box(c, 8, 4, screenW, h - 9, 4, ink);
  box(c, 11, 7, screenW - 6, h - 15, 2, '#143045');
  if (helm) {
    c.save();
    c.translate(8 + screenW / 2, h / 2);
    ring(c, 0, 0, 15, 1.5, color);
    ring(c, 0, 0, 7, 1, '#588696');
    c.rotate(t * 0.7);
    c.fillStyle = color;
    c.fillRect(-1, -15, 2, 15);
    c.restore();
    for (let i = 0; i < 5; i++) {
      c.fillStyle = i === 2 ? '#ffc665' : color;
      c.fillRect(16 + i * 4, 36 - i * 4, 3, 7 + i * 4);
    }
  } else {
    c.strokeStyle = color;
    c.lineWidth = 2;
    c.beginPath();
    for (let x = 14; x < screenW + 4; x += 2) {
      const y = h / 2 + Math.sin(t * 2 + x * 0.17) * 3.5;
      if (x === 14) c.moveTo(x, y);
      else c.lineTo(x, y);
    }
    c.stroke();
  }
  box(c, w - 43, 5, 35, h - 10, 4, '#263748');
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 2; j++) {
      box(
        c,
        w - 39 + i * 10,
        9 + (j * (h - 16)) / 2,
        7,
        (h - 20) / 2,
        1,
        i === 2 && j === 0 ? '#ffc76f' : '#9faeb8',
      );
    }
}

export function paintEngineBells(c: Pen, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.lineJoin = 'round';
  c.strokeStyle = ink;
  c.lineWidth = 4;
  c.fillStyle = '#586c82';
  c.beginPath();
  c.moveTo(0, -21);
  c.lineTo(-38, -35);
  c.lineTo(-38, 35);
  c.lineTo(0, 21);
  c.closePath();
  c.fill();
  c.stroke();
  box(c, -42, -37, 13, 74, 4, ink);
  box(c, -39, -34, 6, 68, 2, '#98deed');
  box(c, -28, -19, 21, 5, 2, '#a2b5c3');
  box(c, -28, 8, 21, 8, 2, '#354558');
  box(c, -10, -31, 17, 62, 5, ink);
  box(c, -7, -28, 10, 56, 3, '#c68341');
  c.restore();
}

export function paintSpecimen(c: Pen, x: number, y: number) {
  c.save();
  c.translate(x, y);
  c.fillStyle = '#14644f';
  c.fillRect(-2, 0, 4, 21);
  for (const side of [-1, 1]) {
    c.beginPath();
    c.ellipse(7 * side, 3 * side, 11, 6, -side * 0.7, 0, Math.PI * 2);
    c.fillStyle = side === 1 ? '#b9ea75' : '#7ed67e';
    c.strokeStyle = '#15493d';
    c.lineWidth = 2;
    c.fill();
    c.stroke();
  }
  c.restore();
}
