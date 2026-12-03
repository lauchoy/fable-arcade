export const RECIPES = [
  { id: 'clover', name: 'Clover', opening: 0.78, flow: 0.33, response: 11, drift: 0, start: -1.04, note: 'Wide mouth · Steady flow', exhibit: 'A wide tasting jar for a first pour.' },
  { id: 'orange', name: 'Orange Blossom', opening: 0.53, flow: 0.29, response: 8, drift: 0.62, start: 0.8, note: 'Medium mouth · Silky flow', exhibit: 'A smaller mouth keeps this light honey from sloshing.' },
  { id: 'buckwheat', name: 'Buckwheat', opening: 0.39, flow: 0.23, response: 4, drift: -0.65, start: -0.8, note: 'Narrow mouth · Thick flow', exhibit: 'Thick honey takes longer to follow the dipper.' },
];

export const LIMIT = 1.65;
export const STEP = 0.26;
export const CLEAN_LIMIT = 0.06;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
const LANDING_SNAP = 0.005;

export function newPour(recipe) {
  return { aim: recipe.start, streamX: recipe.start, fill: 0, spill: 0, pourTime: 0, pouring: false };
}

export function aimPour(pour, direction) {
  pour.aim = clamp(pour.aim + direction * STEP, -LIMIT, LIMIT);
}

export function landing(pour, recipe) {
  return pour.aim + recipe.drift * Math.sin(pour.pourTime * 1.45);
}

export function inMouth(pour, recipe) {
  return Math.abs(pour.streamX) <= recipe.opening;
}

export function tickPour(pour, recipe, dt) {
  if (pour.pouring) pour.pourTime += dt;
  const target = landing(pour, recipe);
  if (Math.abs(target - pour.streamX) <= LANDING_SNAP) pour.streamX = target;
  else pour.streamX += (target - pour.streamX) * -Math.expm1(-dt * recipe.response);
  if (!pour.pouring) return;
  const amount = recipe.flow * dt;
  if (inMouth(pour, recipe)) {
    pour.fill = Math.min(1, pour.fill + amount);
    if (pour.fill === 1) pour.pouring = false;
  } else {
    pour.spill += amount;
  }
}

export function recipeRecord(checkpoints, recipe) {
  return {
    filled: checkpoints.includes('recipe-' + recipe.id),
    clean: checkpoints.includes('clean-' + recipe.id),
  };
}
