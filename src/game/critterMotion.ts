// Local drawing units. The foot contact line is y=23, independent of the body bounce.
export function neutralPose() {
  return {
    lift: 0,
    sway: 0,
    roll: 0,
    squash: 0,
    step: 0,
    reach: 5,
    knee: 7,
    tuck: 0,
    spread: 0,
    arms: 0,
    raise: 0,
    swing: 0,
    wave: 0,
    tail: 0,
    fan: 0,
    twitch: 0,
    nod: 0,
    mouth: 0,
    gaze: 0,
    shut: false,
  };
}
type Pose = ReturnType<typeof neutralPose>;
const rest = neutralPose();
const tau = Math.PI * 2;

// A short gesture with a rest between repeats. Each animal has its own timing.
function pulse(t: number, period: number, duration: number) {
  const f = (t % period) / duration;
  return f >= 1 ? 0 : Math.sin(Math.PI * f) ** 2;
}

export function poseCritter(
  p: Pose,
  id: string,
  index: number,
  phase: number,
  weight: number,
  time: number,
  still: boolean,
) {
  Object.assign(p, rest);
  if (still) return;
  const t = time + index * 0.79;
  const idle = 1 - weight;
  const breath = Math.sin(t * 2.7);
  const s = Math.sin(phase);
  p.step = s * weight;
  p.squash = 0.025 * breath * idle;
  p.shut = time > 0 && t % 3.7 < 0.13;
  switch (id) {
    case 'mint': {
      // Crouch, push off with both feet, then stick the landing.
      const cycle = (phase * 0.72) % tau;
      const air = Math.max(0, Math.sin(cycle * 0.8)) * weight;
      const crouch = cycle > 1.25 * Math.PI ? Math.sin(((cycle - 1.25 * Math.PI) * 4) / 3) * weight : 0;
      const lick = pulse(t, 3.2, 0.6) * idle;
      p.step = 0;
      p.lift = 12 * air - 2 * crouch;
      p.tuck = 2 * air;
      p.squash += 0.19 * crouch - 0.09 * air;
      p.spread = 5 * air + 3 * crouch;
      p.arms = 5 * air;
      p.raise = 6 * air;
      p.roll = 0.12 * air * Math.cos(cycle * 0.8);
      p.mouth = 0.7 * lick;
      p.nod = -2 * lick;
      break;
    }
    case 'gold': {
      // Rock over the planted foot, then flick the other one out.
      const quack = idle * (pulse(t, 3.6, 0.32) + pulse(t + 0.4, 3.6, 0.32));
      p.sway = -4 * p.step;
      p.roll = -0.28 * p.step + 0.09 * quack;
      p.spread = 2 * weight;
      p.lift = 2.5 * s * s * weight;
      p.raise = 8 * quack;
      p.swing = 4 * p.step;
      p.tail = Math.sin(phase * 2) * 0.34 * weight;
      p.mouth = 0.65 * quack;
      p.nod = -2 * quack;
      break;
    }
    case 'violet': {
      // Wings rotate in opposite directions at the shoulders.
      const beat = Math.sin(phase * 1.65);
      const stretch = pulse(t, 4.3, 1.45);
      p.fan = weight * (0.72 * beat - 0.02) + idle * (0.38 - 1.1 * stretch);
      p.step = 0;
      p.lift = weight * (6 + 2.5 * Math.cos(phase * 1.65)) + idle * 2 * stretch;
      p.tuck = 3 * weight;
      p.raise = 2 * weight;
      p.roll = -0.09 * weight + 0.14 * stretch * idle;
      break;
    }
    case 'coral': {
      // Quick sideways scuttle and alternating victory punches.
      const cheer = pulse(t, 3.8, 1.25) * idle;
      p.step = Math.sin(phase * 1.65) * weight;
      p.sway = p.step * 3;
      p.spread = 3 * weight;
      p.knee = 4;
      p.roll = 0.08 * p.step;
      p.arms = 3 * weight + 6 * cheer;
      p.raise = 5 * weight + 13 * cheer;
      p.swing = p.step * 6 + 8 * cheer * Math.sin(t * 14);
      p.wave = 0.35 * Math.sin(t * 14) * cheer;
      break;
    }
    case 'cobalt': {
      // Swim in a shallow S, occasionally chomp at the air.
      const bite = pulse(t, 4.1, 0.54) * idle;
      p.step = Math.sin(phase * 0.8) * weight;
      p.lift = (3 + 2.5 * Math.cos(phase * 0.8)) * weight;
      p.roll = p.step * 0.17 - 0.12 * bite;
      p.tail = -p.step * 0.72 + 0.28 * breath * idle;
      p.swing = -p.step * 3;
      p.knee = 3;
      p.nod = -2 * bite;
      p.mouth = 0.46 * bite;
      break;
    }
    case 'cyan': {
      // Paddle in little circles while the gills ripple.
      const ripple = Math.sin(t * 5);
      p.sway = 2.5 * p.step;
      p.fan = 0.21 * ripple + 0.18 * p.step;
      p.twitch = 0.14 * Math.cos(t * 5);
      p.arms = 3 * weight * Math.cos(phase);
      p.raise = 3 * weight;
      p.swing = 6 * p.step;
      p.roll = 0.1 * breath * idle;
      p.gaze = 2 * Math.sin(t * 1.8) * idle;
      break;
    }
    case 'orange': {
      // A high-stepping prance with a flick of the white-tipped tail.
      const peek = pulse(t, 4.5, 1.4) * idle;
      p.reach = 7;
      p.knee = 10;
      p.lift = 4.5 * weight * s * s;
      p.roll = -0.18 * peek + 0.09 * weight;
      p.tail = 0.42 * p.step + idle * (0.16 * breath + 0.45 * peek * Math.sin(t * 11));
      p.gaze = -4 * peek;
      p.swing = -7 * p.step;
      break;
    }
    case 'rose': {
      // A bouncy trot and a double sniff.
      const sniff = idle * (pulse(t, 3.1, 0.35) + pulse(t + 0.48, 3.1, 0.35));
      p.step = weight * Math.sin(phase * 1.27);
      p.lift = 4 * Math.abs(p.step);
      p.squash += weight * 0.1 * Math.cos(phase * 2.54);
      p.nod = -2 * sniff;
      p.mouth = 0.26 * sniff;
      p.fan = 0.33 * sniff + 0.19 * p.step;
      p.raise = 3 * sniff;
      p.swing = 3 * p.step;
      break;
    }
    case 'chalk': {
      // Long-short skipping rhythm. Each ear listens in turn.
      const hop = Math.sin(phase);
      const bound = weight * (hop > 0 ? 9 : -5) * hop;
      p.step = 0;
      p.lift = bound;
      p.tuck = bound * 0.42;
      p.spread = -bound * 0.45;
      p.roll = -0.13 * hop * weight;
      p.squash += 0.12 * weight - 0.023 * bound;
      p.twitch =
        0.5 * weight * Math.cos(phase) + 0.48 * idle * (pulse(t, 3.4, 0.54) - pulse(t + 0.67, 3.4, 0.54));
      p.fan = 0.12 + 0.2 * idle * pulse(t, 3.4, 1.25);
      p.raise = 0.6 * bound;
      break;
    }
    case 'lime': {
      // Heavy stomps and a very small roar.
      const roar = pulse(t, 4.7, 1.1) * idle;
      p.step = Math.sin(phase * 0.69) * weight;
      p.knee = 10;
      p.roll = -0.15 * p.step - 0.15 * roar;
      p.squash += 0.14 * weight * (1 - Math.abs(Math.sin(phase * 0.69))) - 0.09 * roar;
      p.arms = -3;
      p.raise = 4 + 9 * roar;
      p.nod = -2.5 * roar;
      p.mouth = 0.55 * roar;
      p.swing = 3 * p.step;
      break;
    }
  }
}
