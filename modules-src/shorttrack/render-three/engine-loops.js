// Written by tools/engine-loops.py: the loops inside public/modules/shorttrack-engine.mp3 (start and length in seconds,
// rpm the engine speed each loop was cut at, load whether it was on or off the throttle).
export const ENGINE_LOOPS_FILE='shorttrack-engine.mp3';
export const ENGINE_LOOPS=[
  {name: 'on1', load: 'on', rpm: 4806, start: 0.2, length: 2.221451},
  {name: 'on2', load: 'on', rpm: 5315, start: 2.821451, length: 4.613356},
  {name: 'on3', load: 'on', rpm: 5990, start: 7.834807, length: 3.377823},
  {name: 'on4', load: 'on', rpm: 6643, start: 11.61263, length: 3.550658},
  {name: 'off1', load: 'off', rpm: 5454, start: 15.563288, length: 3.415125},
  {name: 'off2', load: 'off', rpm: 6431, start: 19.378413, length: 2.236893}
];
