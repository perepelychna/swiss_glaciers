// One step per deliberate burst, with a gap between bursts to ignore momentum.
export function createWheelGate({ distance = 95, idle = 170, rest = 480 } = {}) {
  let last = -Infinity;
  let ready = -Infinity;
  let sum = 0;
  let axis;
  let spent = false;
  const gate = (delta, inputAxis, now) => {
    if (!delta) return 0;
    if (now - last > idle || axis !== inputAxis) {
      sum = 0;
      spent = false;
    }
    last = now;
    axis = inputAxis;
    if (spent || now < ready) return 0;
    if (Math.sign(sum) !== Math.sign(delta)) sum = 0;
    sum += delta;
    if (Math.abs(sum) < distance) return 0;
    spent = true;
    ready = now + rest;
    return Math.sign(sum);
  };
  // Hold the next step until `until` (e.g. after a chapter has settled on screen).
  gate.holdUntil = until => { ready = Math.max(ready, until); };
  return gate;
}

export function nextStop(stops, position, direction) {
  return direction > 0 ? stops.find(top => top > position + 2)
    : stops.findLast(top => top < position - 2);
}

export function sceneSelection(chapter, previous, selected, glacierId) {
  if (chapter !== previous) return null;
  return glacierId === undefined ? selected : glacierId || null;
}

export function cameraHome() {
  return { yaw: 0, pitch: 0, zoom: 1 };
}

export function flatMode(requested, hasStage) {
  return requested || !hasStage;
}

export function stepOption(options, direction) {
  let index = options.findIndex(option => option.selected);
  do index += direction;
  while (index >= 0 && index < options.length && options[index].disabled);
  return options[index];
}
