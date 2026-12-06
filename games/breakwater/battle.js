import { clamp, mix, quat } from '../shared/scene-runtime.js';
import { moveCircle, segmentBox } from '../shared/worlds.js';
import {
  LOCKER, MAGAZINE, POINTS, SMOKE_SECONDS, SQUAD_COLUMN_SPACING, SQUAD_HOME, SQUAD_SECONDS, VEHICLE, VEHICLE_LENGTH, VEHICLE_WRECK,
  advanceCapture, deploySmoke, enterPoint, flatDistance, guardsLeft, ringOf, toggleLauncher,
} from './operation.js';

const eyeOf = (s, y = 1.25) => [s.player[0], y, s.player[2]];
const pointAt = (a, b, t) => a.map((v, i) => mix(v, b[i], t));
const boxAt = (p, size) => ({
  min: p.map((v, i) => v - size[i] / 2),
  max: p.map((v, i) => v + size[i] / 2),
});
const CAR_BOX = boxAt([VEHICLE[0], 1, VEHICLE[2]], [2.5, 2.15, VEHICLE_LENGTH]);
const WRECK_ROLL = 0.26;
const CRATE = { translation: [LOCKER[0], 0.85, LOCKER[2]], scale: [1.25, 1.7, 1] };
const TOWER = [0, 2.3, -29.25];
const aimVector = s => [
  Math.sin(s.yaw) * Math.cos(s.pitch), Math.sin(s.pitch), -Math.cos(s.yaw) * Math.cos(s.pitch),
];
const targetOf = enemy => [enemy.origin[0], 0.93, enemy.origin[2]];
const hitBoxOf = enemy => boxAt(targetOf(enemy), [1.4, 1.85, 1.05]);

function firstHit(a, b, candidates) {
  let hit = null;
  for (const candidate of candidates) {
    const impact = candidate.intersect ? candidate.intersect(a, b) : segmentBox(a, b, candidate.box);
    if (impact && (!hit || impact.t < hit.t)) hit = { ...candidate, t: impact.t };
  }
  return hit;
}

export function battle(e, presentation, start, lifecycle) {
  const s = e.state;
  const obstacles = [...e.base.values()].filter(node => node.label === 'solid')
    .map(node => node.id === 'cover-2' ? boxAt(CRATE.translation, CRATE.scale) : boxAt(node.translation, node.scale));
  const walls = obstacles.map(box => ({ box, kind: 'cover' }));
  const hull = e.base.get('vehicle-body');
  const [width, height, length] = hull.scale;
  const sin = Math.sin(WRECK_ROLL), cos = Math.cos(WRECK_ROLL);
  const [x, y, z] = hull.translation;
  const [wx, wy, wz] = VEHICLE_WRECK;
  const localHull = boxAt(hull.translation, hull.scale);
  const toWreckSpace = ([px, py, pz]) => [
    (px - wx) * cos + (py - wy) * sin,
    (py - wy) * cos - (px - wx) * sin,
    pz - wz,
  ];
  const liveCar = { box: CAR_BOX, kind: 'car' };
  const wreck = {
    kind: 'cover',
    box: boxAt([wx + x * cos - y * sin, wy + x * sin + y * cos, wz + z],
      [width * cos + height * sin, width * sin + height * cos, length]),
    intersect: (a, b) => segmentBox(toWreckSpace(a), toWreckSpace(b), localHull),
  };
  const vehicleCover = () => s.vehicleHp ? liveCar : wreck;
  const rearWall = e.base.get('back-wall');
  const lastSquadRow = rearWall.translation[2] - rearWall.scale[2] / 2 - 0.5;
  const squadRowSpacing = 1;
  const squadYard = Array.from({ length: 6 }, (_, i) => [-1.8 + (i % 3) * 1.8, 0, -28.25 + Math.floor(i / 3) * 0.65]);
  Object.assign(s, { fired: 0, defeats: 0, charge: 0, vx: 0, vz: 0, enemies: Array.from({ length: 6 }, (_, id) =>
    ({ id, area: Math.floor(id / 2), origin: e.point('enemy-' + id) })) });
  let towerNext;
  let reloading;
  const touch = matchMedia('(any-pointer: coarse)');
  let engagedAt;
  for (const [i, point] of POINTS.entries()) {
    const id = 'zone-' + i;
    const [x, y] = e.point(id);
    e.set(id, { translation: [x, y, point.ring] });
  }
  function arrive(area, low = false) {
    enterPoint(s, area, low);
    towerNext = 5.2;
    s.vx = 0; s.vz = 0;
    reloading = false;
    engagedAt = null;
    presentation.clearInputs();
    for (let i = 0; i < POINTS.length; i++) e.scale('zone-' + i, i === area ? 1.36 : 0.0001);
  }
  arrive(start.area, start.low);
  if (start.resumed) presentation.say('Checkpoint resumed at ' + POINTS[s.area].name + '.');

  function mark(key, score) {
    s.marks ??= [];
    if (s.marks.includes(key)) return;
    s.marks.push(key);
    e.score += score;
    Arcade.mark(e.id, key);
    Arcade.score(e.id, e.score);
  }

  function launcher() {
    const message = toggleLauncher(s);
    if (message) { presentation.say(message); return; }
    mark('launcher', 100);
    presentation.say(s.equipped ? 'Launcher equipped. Aim at the armoured car.' : 'Rifle equipped.');
    presentation.tone(440);
  }

  function smoke() {
    const message = deploySmoke(s);
    if (message) { presentation.say(message); return; }
    mark('smoke', 100);
    presentation.say('Smoke out. Enter the ring to bring the squad across.');
    presentation.tone(180);
  }

  function reload() {
    if (s.equipped) { presentation.say('Launcher re-arms between shots.'); return; }
    if (s.reload) return;
    if (s.ammo === MAGAZINE) { presentation.say('Rifle magazine is full.'); return; }
    s.reload = 0.95;
    reloading = true;
    presentation.say('Reloading rifle.');
    presentation.tone(260);
  }

  function trace(a, b, enemy = false) {
    s.tracers = s.tracers.slice(-11);
    s.tracers.push({ a, b, age: 0, enemy });
  }

  function fire(crouch = false) {
    if (s.cooldown || (!s.equipped && s.reload)) return;
    if (!s.equipped && s.ammo === 0) { reload(); return; }
    const rocket = s.equipped;
    if (!rocket) s.ammo--;
    s.cooldown = rocket ? 0.65 : 0.19;
    s.fired++;
    const a = eyeOf(s, crouch ? 0.8 : 1.25), b = aimVector(s).map((v, i) => a[i] + v * 26);
    const targets = s.enemies.filter(enemy => enemy.area === s.area && enemy.hp > 0)
      .map(enemy => ({ box: hitBoxOf(enemy), kind: 'guard', enemy }));
    const hit = firstHit(a, b, [...walls, ...targets, vehicleCover()]);
    trace(a, pointAt(a, b, hit?.t ?? 1));
    presentation.tone(rocket ? 105 : 210);
    if (!hit) { presentation.say('Shot missed.', 'fire'); return; }
    if (hit.kind === 'cover') { presentation.say('Shot hit cover.', 'fire'); return; }
    if (hit.kind === 'car') {
      if (s.area !== 1) { presentation.say('The armoured car guards Point B.', 'fire'); return; }
      if (!rocket) { presentation.say('Rifle fire cannot damage the armoured car.', 'fire'); return; }
      s.vehicleHp--;
      if (s.vehicleHp) presentation.say('Armour cracked. One launcher hit left.');
      else {
        s.equipped = false;
        mark('vehicle', 500);
        presentation.say('Armoured car disabled. Rifle equipped.');
      }
      return;
    }
    hit.enemy.hp = Math.max(0, hit.enemy.hp - (rocket ? 2 : 1));
    if (hit.enemy.hp) presentation.say('Guard hit.', 'fire');
    else {
      mark('target-' + hit.enemy.id, 250);
      presentation.say(guardsLeft(s) ? 'Guard down.' : 'Guards cleared.');
    }
  }

  function exposed(from, to) {
    return !firstHit(from, to, [...walls, vehicleCover()]);
  }

  function threat(from, damage, source, targetHeight) {
    const to = eyeOf(s, targetHeight);
    if (!exposed(from, to)) return false;
    trace(from, to, true);
    s.health = Math.max(0, s.health - damage);
    s.hurt = 0.6;
    presentation.say(source + ' hit you. Break line of sight behind cover.');
    presentation.tone(125);
    if (!s.health) {
      s.defeats++;
      arrive(s.area);
      e.started = e.auto;
      presentation.say('Point reset. Your checkpoint and a fresh kit are ready.');
      presentation.retry(POINTS[s.area]);
      return true;
    }
    return false;
  }

  function updateThreats(targetHeight) {
    s.threats = 0;
    const touchCombat = touch.matches && !e.auto;
    if (touchCombat && engagedAt === null) return false;
    const time = touchCombat ? (s.time - engagedAt) * 0.7 : s.time;
    for (const enemy of s.enemies) {
      if (enemy.area !== s.area || !enemy.hp) continue;
      const from = targetOf(enemy);
      if (flatDistance(s.player, from) > 13 || !exposed(from, eyeOf(s, targetHeight))) {
        enemy.nextFire = Math.max(enemy.nextFire, time + 0.7);
        continue;
      }
      if (time >= enemy.nextFire) {
        enemy.nextFire = time + 3.4;
        if (threat(from, touchCombat ? 8 : 14, 'A guard', targetHeight)) return true;
      } else if (enemy.nextFire - time < 0.65) s.threats++;
    }
    const source = s.area === 1 && s.vehicleHp ? [0, 1.95, VEHICLE[2] + 1.8]
      : s.area === 2 && !s.smoke ? TOWER : null;
    if (source && flatDistance(s.player, source) <= 14 && exposed(source, eyeOf(s, targetHeight))) {
      if (time >= towerNext) {
        towerNext = time + 3.2;
        if (threat(source, touchCombat ? 14 : 24, s.area === 1 ? 'The armoured car' : 'The tower', targetHeight)) return true;
      } else if (towerNext - time < 0.75) s.threats++;
    } else towerNext = Math.max(towerNext, time + 0.85);
    return false;
  }

  function move(dx, dz, dt) {
    s.player = moveCircle(s.player, dx * dt, dz * dt, [...obstacles, vehicleCover().box]);
    s.player[2] = Math.max(POINTS[s.area].ring - 2.7, s.player[2]);
  }

  function face(point) {
    const [x, y, z] = point.map((v, i) => v - eyeOf(s)[i]);
    s.yaw = Math.atan2(x, -z);
    s.pitch = Math.atan2(y, Math.hypot(x, z));
  }

  function attract(dt) {
    const ring = ringOf(s);
    if (s.area === 1 && s.vehicleHp) {
      if (!s.launcher) {
        move(clamp(LOCKER[0] - s.player[0], -1, 1) * 4, -3.8, dt);
        if (flatDistance(s.player, LOCKER) <= 2.3) launcher();
        return;
      }
      if (s.player[0] < -0.1) { move(4, 0, dt); return; }
      face([0, 1.2, VEHICLE[2]]); fire(); return;
    }
    const live = s.enemies.filter(enemy => enemy.area === s.area && enemy.hp > 0);
    const target = live.find(enemy => exposed(eyeOf(s), targetOf(enemy)));
    if (target) { face(targetOf(target)); fire(); return; }
    if (s.area === 2 && !s.smoke && !live.length && flatDistance(s.player, ring) <= 5.3) smoke();
    move(clamp(-s.player[0], -1, 1) * 4, clamp(ring[2] - s.player[2], -1, 1) * 4.5, dt);
    s.yaw = 0; s.pitch = 0;
  }

  function camera(crouch) {
    const eye = eyeOf(s, crouch ? 0.8 : 1.25);
    e.camera = { eye, target: aimVector(s).map((v, i) => eye[i] + v), fov: 75 };
    const photo = e.params.get('view');
    if (photo === 'wide' || photo === '1') e.camera = { eye: [12, 12, 10], target: [0, 0, -13], fov: 55 };
    else if (photo === 'vehicle' || photo === '3') e.camera = { eye: [4, 3, -12], target: [0, 1, VEHICLE[2]], fov: 45 };
    else if (photo === 'soldier' || photo === '4') e.camera = { eye: [-2, 1.5, 5], target: [-3, 0.8, 2.5], fov: 40 };
  }

  function draw(dt, crouch) {
    for (const enemy of s.enemies) {
      if (!enemy.hp) enemy.fall = Math.min(1, enemy.fall + 3 * dt);
      e.set('enemy-' + enemy.id, {
        rotation: quat([0, 1, 0], Math.atan2(s.player[0] - enemy.origin[0], s.player[2] - enemy.origin[2])),
        scale: [1, Math.max(0.001, 1 - enemy.fall), 1],
      });
    }
    const firstSquadRow = Math.min(s.player[2] + 2, lastSquadRow - squadRowSpacing);
    for (let i = 0; i < SQUAD_HOME.length; i++) {
      const progress = s.squad / SQUAD_SECONDS;
      const formation = [s.player[0] - 3.9 + (i % 3) * SQUAD_COLUMN_SPACING, 0,
        firstSquadRow + Math.floor(i / 3) * squadRowSpacing];
      e.set('squad-' + i, {
        translation: s.area === 2 ? pointAt(SQUAD_HOME[i], squadYard[i], progress) : formation,
        rotation: quat([0, 1, 0], Math.PI),
      });
      if (s.area === 2) for (let j = 0; j < 2; j++) {
        const crossing = progress > 0 && progress < 1 && !presentation.reduced.matches;
        e.rotate('squad-' + i + '-leg-' + j, [1, 0, 0], crossing ? Math.sin(s.squad * 9 + j * Math.PI + i) * 0.37 : 0);
      }
    }
    if (!presentation.reduced.matches) e.set('aircraft', { translation: [-25 + e.t * 3 % 50, 12, -16] });
    e.set('vehicle', { translation: s.vehicleHp ? VEHICLE : VEHICLE_WRECK, rotation: quat([0, 0, 1], s.vehicleHp ? 0 : WRECK_ROLL) });
    const fog = s.smoke ? clamp((SMOKE_SECONDS - s.smoke) * 4, 0.01, 1) * clamp(s.smoke, 0.01, 1) : 0.001;
    e.set('smoke', { translation: [0, 1.3, -29.25], scale: [fog * 2.9, fog * 0.7, fog * 0.4] });
    const eye = eyeOf(s, crouch ? 0.8 : 1.25);
    e.set('weapon', {
      translation: [eye[0] + Math.cos(s.yaw) * 0.36 + Math.sin(s.yaw) * 0.55,
        eye[1] - 0.4 - (s.reload && !s.equipped ? 0.22 : 0),
        eye[2] + Math.sin(s.yaw) * 0.36 - Math.cos(s.yaw) * 0.55],
      rotation: quat([0, 1, 0], -s.yaw),
    });
    e.set('weapon-barrel', { scale: s.equipped ? [0.3, 1.1, 0.3] : [0.15, 1.1, 0.15] });
    s.tracers = s.tracers.filter(shot => (shot.age += dt) < 0.24);
    for (let i = 0; i < 12; i++) {
      const shot = s.tracers[i];
      e.hide('shot-' + i, !shot);
      if (shot) e.set('shot-' + i, {
        translation: pointAt(shot.a, shot.b, Math.min(1, 0.35 + shot.age * 4)),
        material: shot.enemy ? 'coral' : 'glow',
      });
    }
    const active = ringOf(s);
    camera(crouch);
    e.assets?.beforeRender?.(e);
    presentation.draw(s, {
      ring: e.project([0, 0.16, active[2]]),
      crate: s.area === 1 && !s.launcher && s.vehicleHp ? e.project([LOCKER[0], 1.85, LOCKER[2]]) : null,
      car: s.area === 1 && s.vehicleHp ? e.project([0, 2.25, VEHICLE[2]]) : null,
    });
  }

  e.set('cover-2', CRATE);
  function look(dx, dy, sensitivity) {
    if (e.done || e.frozen || presentation.paused()) return;
    s.yaw += dx * sensitivity;
    s.pitch = clamp(s.pitch - dy * sensitivity, -0.72, 0.72);
  }
  e.touchLook = (dx, dy) => look(dx, dy, 0.006);
  e.canvas.addEventListener('pointermove', event => {
    if (event.pointerType !== 'touch' && (document.pointerLockElement === e.canvas
      || event.buttons & 2 || (e.params.has('drag') && event.buttons & 1))) {
      look(event.movementX, event.movementY, 0.003);
    }
  });
  presentation.controls({ launcher, smoke, reload });

  let elapsed = e.elapsed;
  e.update = dt => {
    const paused = presentation.paused();
    if (paused) e.elapsed = elapsed;
    else elapsed = e.elapsed;
    const crouch = e.keys.has('KeyC');
    if (!e.done && !e.frozen && !paused && (e.started || e.auto)) {
      s.time += dt;
      s.cooldown = Math.max(0, s.cooldown - dt);
      s.hurt = Math.max(0, s.hurt - dt);
      if (reloading) {
        s.reload = Math.max(0, s.reload - dt);
        if (!s.reload) { s.ammo = MAGAZINE; reloading = false; presentation.say('Rifle reloaded.'); }
      }
      if (e.auto) attract(dt);
      else {
        if (e.pressed.has('KeyR')) reload();
        if (e.pressed.has('KeyG')) smoke();
        if (e.pressed.has('Digit2')) launcher();
        const held = key => presentation.held(key) || e.keys.has(key);
        s.yaw += ((held('ArrowRight') ? 1 : 0) - (held('ArrowLeft') ? 1 : 0)) * dt * 1.75;
        s.pitch = clamp(s.pitch + ((held('ArrowUp') ? 1 : 0) - (held('ArrowDown') ? 1 : 0)) * dt * 1.45, -0.72, 0.72);
        const forward = Number(held('KeyW')) - Number(held('KeyS')), strafe = Number(held('KeyD')) - Number(held('KeyA'));
        const speed = (crouch ? 2 : held('ShiftLeft') ? 5.7 : 3.8) / Math.max(1, Math.hypot(forward, strafe));
        s.vx = (Math.sin(s.yaw) * forward + Math.cos(s.yaw) * strafe) * speed;
        s.vz = (-Math.cos(s.yaw) * forward + Math.sin(s.yaw) * strafe) * speed;
        move(s.vx, s.vz, dt);
        const firing = presentation.shotPending() || e.pointer.down || e.pressed.has('Space');
        if (touch.matches && engagedAt === null && (forward || strafe || firing)) engagedAt = s.time;
        if (presentation.shotPending() && !s.cooldown && (s.equipped || !s.reload)) {
          if (s.equipped || s.ammo) presentation.takeShot();
          fire(crouch);
        } else if (e.pointer.down || e.pressed.has('Space')) fire(crouch);
        if (!touch.matches && e.pointer.clicks.some(click => click.button === 0)
          && document.pointerLockElement !== e.canvas) e.canvas.requestPointerLock?.()?.catch?.(() => {});
      }
      if (!updateThreats(crouch ? 0.8 : 1.25)) {
        const screened = s.smoke > 0;
        if (advanceCapture(s, dt)) {
          mark('area-' + s.area, 500);
          if (s.area === 2) {
            s.captures = POINTS.length;
            lifecycle.complete();
          } else {
            const cleared = POINTS[s.area];
            arrive(s.area + 1);
            e.started = e.auto;
            lifecycle.save();
            presentation.say('Point ' + cleared.letter + ' secured. Kit replenished.');
            presentation.tone(640);
          }
        } else if (screened && !s.smoke) presentation.say('Smoke cleared. The squad fell back. Throw fresh smoke to try again.');
      }
    }
    draw(dt, crouch);
  };
}
