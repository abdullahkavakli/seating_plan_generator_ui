// Run from the repository root with Node.js 22.7+:
// node --test tests/step-plan.test.mjs
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

// Provide just the DOM surface used by initPlan and its event handlers.
// The selection logic, store and seat moves all come from the app.
Object.defineProperty(globalThis, 'localStorage', { value: { getItem: () => null }, configurable: true });
const { initPlan } = await import('../docs/js/step-plan.js');
const { getState, set } = await import('../docs/js/store.js');
const { showToast } = await import('../docs/js/ui.js');

function element() {
  const listeners = new Map();
  const classes = new Set();
  return {
    classList: {
      contains: name => classes.has(name),
      toggle: (name, on) => on ? classes.add(name) : classes.delete(name),
      add: name => classes.add(name),
      remove: name => classes.delete(name),
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    emit(type, props = {}) {
      for (const fn of listeners.get(type) ?? []) fn({ preventDefault() {}, ...props });
    },
  };
}

// Two rows: 1 2 | 3 4 and 5 6 | 7 8. Column C is a corridor.
const columns = [...'ABCDE'].map(letter => ({ letter, type: letter === 'C' ? 'corridor' : 'seat' }));
const seats = Array.from({ length: 8 }, (_, i) => ({
  n: i + 1, col: 'ABDE'[i % 4], band: Math.floor(i / 4),
}));
const room = { columns, seats };
const wrap = element();
const multi = element();
const toast = {};
const controls = { 'grid-wrap': wrap, 'multi-select-toggle': multi, toast };
globalThis.document = {
  ...element(),
  getElementById: id => controls[id] ?? null,
  querySelector: () => null,
  querySelectorAll: () => [],
};
globalThis.window = element();
let cells;
wrap.querySelectorAll = () => cells;
wrap.querySelector = selector => cells.find(cell => selector.includes(`[data-seat="${cell.dataset.seat}"]`));
initPlan({ rooms: { A: room, B: room } });

function setup(indices, activeRoom = 'A') {
  const entries = indices.map((studentIdx, i) => ({ seat: i + 1, studentIdx }));
  set({ activeRoom, plan: { ...getState().plan, [activeRoom]: entries } });
  cells = entries.map(({ seat, studentIdx }) => {
    const cell = element();
    cell.dataset = { seat: String(seat), room: activeRoom };
    cell.classList.add(studentIdx == null ? 'empty' : 'occupied');
    cell.closest = () => cell;
    return cell;
  });
}

function click(n, shiftKey = false) {
  wrap.emit('click', { target: cells[n - 1], shiftKey });
}

function marked(className = 'selected') {
  return cells.filter(cell => cell.classList.contains(className)).map(cell => Number(cell.dataset.seat));
}

function occupants(roomId = 'A') {
  return getState().plan[roomId].map(entry => entry.studentIdx);
}

beforeEach(() => {
  set({ step: 3, plan: {}, planEdited: false });
  setup([0, 1, null, null, 2, 3, null, null]);
  document.emit('keydown', { key: 'Escape' });
  multi.checked = false;
  multi.emit('change');
  toast.hidden = true;
});

test('initial Shift+click ignores empty seats and leaves no range anchor', () => {
  click(8, true);
  assert.deepEqual(marked(), []);
  click(1, true);
  assert.deepEqual(marked(), [1]); // student index zero is occupied
});

test('Shift+Enter ignores empty seats in multi-select mode and ranges merge', () => {
  multi.checked = true;
  multi.emit('change');
  wrap.emit('keydown', { target: cells[7], key: 'Enter', shiftKey: true });
  assert.deepEqual(marked(), []);
  wrap.emit('keydown', { target: cells[5], key: 'Enter', shiftKey: true });
  assert.deepEqual(marked(), [6]);
  click(1);
  click(2, true);
  assert.deepEqual(marked(), [1, 2, 6]);
});

test('empty endpoints bound a rectangle but empty seats inside it are skipped', () => {
  setup([0, null, 1, 2, 3, 4, null, 5]);
  click(1);
  click(7, true);
  assert.deepEqual(marked(), [1, 3, 5, 6]);
});

test('an ordinary click can still move student zero to an empty seat', () => {
  click(1);
  click(3);
  assert.deepEqual(occupants(), [null, 1, 0, null, 2, 3, null, null]);
});

test('dragging two full columns across a corridor realigns vertical overflow', () => {
  click(1);
  click(6, true);
  const dataTransfer = { setData() {} };
  wrap.emit('dragstart', { target: cells[1], dataTransfer });
  wrap.emit('dragover', { target: cells[7], dataTransfer });
  assert.equal(dataTransfer.dropEffect, 'move');
  assert.deepEqual(marked('drop-target'), [3, 4, 7, 8]);
  wrap.emit('drop', { target: cells[7], dataTransfer });
  assert.deepEqual(occupants(), [null, null, 0, 1, null, null, 2, 3]);
  assert.equal(getState().planEdited, true);
});

test('partial columns cannot overflow and leave the plan unchanged', t => {
  t.after(() => clearTimeout(showToast._timer));
  setup([0, 1, null, null, 2, null, null, null]);
  const original = occupants();
  click(1);
  click(6, true);
  assert.deepEqual(marked(), [1, 2, 5]);
  click(7);
  assert.equal(toast.hidden, false);
  assert.deepEqual(occupants(), original);
  assert.equal(getState().planEdited, false);
});

test('an overlapping move keeps displaced students and preserves group order', () => {
  setup([0, 1, 2, null, 3, 4, 5, null]);
  click(1);
  click(6, true);
  click(2);
  assert.deepEqual(occupants(), [2, 0, 1, null, 5, 3, 4, null]);
});

test('Shift+click on an empty seat in another room preserves the source group', () => {
  click(1);
  click(2, true);
  setup([null, null, 4, null, null, null, null, null], 'B');
  click(8, true);
  assert.deepEqual(marked(), []);
  click(3);
  assert.deepEqual(occupants('A'), [4, null, null, null, 2, 3, null, null]);
  assert.deepEqual(occupants('B'), [null, null, 0, 1, null, null, null, null]);
});
