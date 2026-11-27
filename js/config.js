// ─────────────────────────────────────────────────────────────
//  CONFIG — edit these to change the building, bags or alerts.
//  Nothing else in the code needs to change.
// ─────────────────────────────────────────────────────────────
export const CONFIG = {
  // Building
  FLOORS: 4,
  ROOMS_PER_SIDE: 4,        // rooms on each side of the hallway (→ 8 per floor)
  BEDS_PER_ROOM: 2,         // 1–2 fits the room nicely

  // IV bag + load cell model
  BAG_CAPACITY_ML: 500,
  EMPTY_BAG_G: 30,          // tare weight of an empty bag + line
  SALINE_DENSITY: 1.005,    // g/mL
  SENSOR_NOISE_G: 0.6,      // ± load cell noise in the simulation

  // Alert thresholds (% volume remaining)
  THRESHOLDS: { LOW: 20, CRITICAL: 10, ALARM: 2 },
  HYSTERESIS_PCT: 1,        // must recover this much above a threshold to clear it (stops flicker)

  // Simulation
  USE_SIMULATION: true,     // false → drive bags from real sensors (see WEBSOCKET_URL)
  WEBSOCKET_URL: null,      // e.g. 'ws://192.168.1.50:81' (ESP32 + HX711 sending {bedId, weight_g})
  SEED: 20261127,           // change for a different random ward
  DRIP_RATE_ML_HR: [50, 250],
  TICK_MS: 1000,
  SPEEDS: [1, 10, 60],
  DEFAULT_SPEED: 10,
  NURSE_RESPONSE: { enabled: true, minMinutes: 4, maxMinutes: 15 }, // sim-minutes in Alarm before a nurse swaps the bag

  // Layout (world units ≈ metres)
  LAYOUT: {
    ROOM_W: 4.2, ROOM_D: 5, HALL_W: 2.6,
    WALL_H: 1.0, WALL_T: 0.12, SLAB_T: 0.3, MARGIN: 0.6,
    FLOOR_GAP: 4.2,            // vertical spacing between floors
    FLOOR_GAP_EXPLODED: 8.5,   // spacing when "Explode floors" is on
  },

  // Camera / tour
  CAMERA_MS: 1000,
  TOUR_PAUSE_MS: 3000,
};

export const STATUS_META = {
  normal:   { label: 'Normal',   color: '#2dd4bf', rank: 0 },
  low:      { label: 'Low',      color: '#f59e0b', rank: 1 },
  critical: { label: 'Critical', color: '#ef4444', rank: 2 },
  alarm:    { label: 'Alarm',    color: '#ff1f4b', rank: 3 },
};

export const STATUS_ORDER = ['normal', 'low', 'critical', 'alarm'];
