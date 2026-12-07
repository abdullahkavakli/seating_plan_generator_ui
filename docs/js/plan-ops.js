// Hand edits to a generated plan. Every change marks the plan as edited, so
// later setting changes ask before throwing the edits away.

import { update } from './store.js';
import { formatLongName } from './parse.js';

export function findEntry(s, room, seat) {
  return s.plan?.[room]?.find((entry) => entry.seat === seat) ?? null;
}

// Occupied ↔ occupied swaps two students; occupied ↔ empty moves one.
// Works across rooms too.
export function swapSeats(a, b) {
  update((s) => {
    const x = findEntry(s, a.room, a.seat);
    const y = findEntry(s, b.room, b.seat);
    if (!x || !y || x === y) return;
    if (x.studentIdx == null && y.studentIdx == null) return;
    [x.studentIdx, y.studentIdx] = [y.studentIdx, x.studentIdx];
    s.planEdited = true;
  });
}

// Moves or swaps a group of seats preserving exact relative order.
// Handles disjoint swaps, moves into empty regions, cross-room moves, and
// overlapping shifts inside the same room without losing any student.
export function moveSeatGroup(srcRoom, srcSeats, dstRoom, dstSeats) {
  if (!srcSeats.length || srcSeats.length !== dstSeats.length) return false;
  if (srcRoom === dstRoom && srcSeats.every((n, i) => n === dstSeats[i])) return false;
  let changed = false;
  update((s) => {
    const srcEntries = srcSeats.map((n) => findEntry(s, srcRoom, n));
    const dstEntries = dstSeats.map((n) => findEntry(s, dstRoom, n));
    if (srcEntries.some((e) => !e) || dstEntries.some((e) => !e)) return;
    const hasAnyStudent = srcEntries.some((e) => e.studentIdx != null)
      || dstEntries.some((e) => e.studentIdx != null);
    if (!hasAnyStudent) return;

    const srcVals = srcEntries.map((e) => e.studentIdx);
    const srcSet = new Set(srcEntries);
    const dstSet = new Set(dstEntries);
    const displacedVals = dstEntries
      .filter((e) => !srcSet.has(e))
      .map((e) => e.studentIdx);
    const vacatedEntries = srcEntries.filter((e) => !dstSet.has(e));

    for (let i = 0; i < dstEntries.length; i++) {
      dstEntries[i].studentIdx = srcVals[i];
    }
    for (let i = 0; i < vacatedEntries.length; i++) {
      vacatedEntries[i].studentIdx = displacedVals[i] ?? null;
    }
    s.planEdited = true;
    changed = true;
  });
  return changed;
}

// Moves all occupied students from srcSeats in srcRoom into sequential empty
// seats of dstRoom. Returns { moved, needed, free }.
export function moveStudentsToRoom(srcRoom, srcSeats, dstRoom) {
  if (!srcRoom || !dstRoom || srcRoom === dstRoom || !srcSeats.length) {
    return { moved: 0, needed: 0, free: 0 };
  }
  let result = { moved: 0, needed: 0, free: 0 };
  update((s) => {
    const dstEntries = s.plan?.[dstRoom];
    if (!dstEntries) return;
    const occupied = srcSeats
      .map((n) => findEntry(s, srcRoom, n))
      .filter((e) => e && e.studentIdx != null);
    const emptyDst = dstEntries.filter((e) => e.studentIdx == null);
    result = { moved: 0, needed: occupied.length, free: emptyDst.length };
    if (!occupied.length || emptyDst.length < occupied.length) return;

    for (let i = 0; i < occupied.length; i++) {
      emptyDst[i].studentIdx = occupied[i].studentIdx;
      occupied[i].studentIdx = null;
    }
    s.planEdited = true;
    result.moved = occupied.length;
  });
  return result;
}

export function clearSeat(room, seat) {
  update((s) => {
    const entry = findEntry(s, room, seat);
    if (!entry || entry.studentIdx == null) return;
    entry.studentIdx = null;
    s.planEdited = true;
  });
}

// Edit the seated student, or add a new student to an empty seat.
export function saveSeatStudent(room, seat, id, rawName) {
  update((s) => {
    const entry = findEntry(s, room, seat);
    if (!entry) return;
    if (entry.studentIdx != null) {
      const student = s.students[entry.studentIdx];
      student.id = id;
      student.rawName = rawName;
      student.name = formatLongName(rawName);
    } else {
      s.students.push({ id, rawName, name: formatLongName(rawName) });
      entry.studentIdx = s.students.length - 1;
    }
    s.planEdited = true;
  });
}

// How many students hold a seat in the plan (a cleared seat leaves one out).
export function placedCount(s) {
  if (!s.plan) return 0;
  const placed = new Set();
  for (const entries of Object.values(s.plan)) {
    for (const entry of entries) if (entry.studentIdx != null) placed.add(entry.studentIdx);
  }
  return placed.size;
}
