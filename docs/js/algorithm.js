// Seeded shuffle + sequential seat assignment.
// Port of generate_seating_plan from seating_plan_generator.py. Python-seed
// compatibility is not a goal; reproducibility within this app is (same seed
// + same list + same rooms => same plan).

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function randomSeed() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return buf[0] % 1000000; // short enough to note down and re-enter
}

export function shuffle(arr, rng) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

// Orders seats vertically across corridor-separated blocks using ONLY
// even-indexed columns within each block (0, 2, 4...) top-to-bottom, leaving
// odd-indexed columns (1, 3, 5...) empty so every student has a corridor or
// empty seat on both left and right.
function verticalSeatOrder(room) {
  if (!room || !Array.isArray(room.seats)) return [];
  const byCol = new Map();
  for (const s of room.seats) {
    if (!byCol.has(s.col)) byCol.set(s.col, []);
    byCol.get(s.col).push(s);
  }
  for (const list of byCol.values()) {
    list.sort((a, b) => a.band - b.band || a.n - b.n);
  }
  const ordered = [];
  let blockColIdx = 0;
  for (const c of room.columns || []) {
    if (c.type === 'corridor') {
      blockColIdx = 0;
      continue;
    }
    if (blockColIdx % 2 === 0) {
      const colSeats = byCol.get(c.letter);
      if (colSeats) ordered.push(...colSeats);
    }
    blockColIdx++;
  }
  return ordered;
}

export function totalCapacity(selectedRooms, rooms, customCapacities) {
  return selectedRooms.reduce((sum, id) => {
    const cap = customCapacities[id] ?? rooms[id].capacity;
    return sum + Math.min(cap, rooms[id].capacity);
  }, 0);
}

// Returns {plan, usedSeed}. plan: {roomId: [{seat, cell, studentIdx|null}]}
// — one entry per physical seat of the room, in seat-number order.
// studentIdx indexes into the students array so inline edits stay linked.
export function assign(students, selectedRooms, rooms, customCapacities, seed, placementMode = 'standard') {
  const usedSeed = seed === '' || seed == null ? randomSeed() : Number(seed) >>> 0;
  const rng = mulberry32(usedSeed);

  const order = shuffle(students.map((_, i) => i), rng);

  const capacity = totalCapacity(selectedRooms, rooms, customCapacities);
  if (students.length > capacity) {
    const err = new Error('capacity');
    err.code = 'capacity';
    err.capacity = capacity;
    throw err;
  }

  const plan = {};
  let next = 0;
  for (const roomId of selectedRooms) {
    const room = rooms[roomId];
    const cap = Math.min(customCapacities[roomId] ?? room.capacity, room.capacity);
    const fillOrder = placementMode === 'vertical' ? verticalSeatOrder(room) : room.seats;
    const assignedBySeat = new Map();
    let filled = 0;
    for (const s of fillOrder) {
      if (next >= order.length || filled >= cap) break;
      assignedBySeat.set(s.n, order[next++]);
      filled++;
    }
    plan[roomId] = room.seats.map((s) => ({
      seat: s.n,
      cell: s.cell,
      studentIdx: assignedBySeat.has(s.n) ? assignedBySeat.get(s.n) : null,
    }));
  }
  return { plan, usedSeed };
}
