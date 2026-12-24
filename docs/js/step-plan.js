// Step 3: the seating plan. Room tabs, the seat-field toggles, seed and
// reshuffle, and the grid with three ways to rearrange it: tap a seat then
// another (works on touch screens and across rooms), drag and drop (mouse),
// and the seat editor (double-click or the selection bar).

import { getState, set, update, setCellField, reorderCellFields, effectiveCaps, CELL_KEYS } from './store.js';
import { assign } from './algorithm.js';
import { t, esc } from './i18n.js';
import { renderGrid, renderRoomTabs } from './grid.js';
import { initDnd } from './dnd.js';
import { initEdit, openEditor, closeEditor, isEditorOpen } from './edit.js';
import { swapSeats, moveSeatGroup, moveStudentsToRoom, clearSeat, findEntry, placedCount } from './plan-ops.js';
import { askConfirm, showToast } from './ui.js';

let classrooms = null;
let selectedRoom = null;    // room of current selection (single or multi)
let selectedSeats = [];     // seat numbers in selectedRoom, sorted by (colIdx, band)
let selectionAnchor = null; // last clicked seat number for Shift+Click range selection
let multiMode = false;      // true while "Multi-select" checkbox is ticked
let justDragged = false;    // prevents trailing click right after dragend
let lastSwap = null;        // the latest tap swap, so a double-click can take it back
let previewUrl = null;      // active Blob URL for the Step 3 PDF preview modal

export function initPlan(cls) {
  classrooms = cls;
  const wrap = document.getElementById('grid-wrap');

  const roomTabs = document.getElementById('room-tabs');
  if (roomTabs) {
    roomTabs.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-room-tab]');
      if (tab) {
        closeEditor();
        set({ activeRoom: tab.dataset.roomTab });
      }
    });
  }

  const chipGroup = document.querySelector('.chip-group');
  if (chipGroup) {
    chipGroup.querySelectorAll('.toggle-chip[data-field]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const key = chip.dataset.field;
        update((s) => setCellField(s, key, !s.cellFields[key]));
      });
    });

    // Vertical drag-and-drop reordering for seat card fields.
    let dragField = null;
    let dropAfter = false;
    const clearFieldDrag = () => {
      chipGroup.querySelectorAll('.toggle-chip').forEach((n) => {
        n.classList.remove('is-dragging', 'drag-over-top', 'drag-over-bottom');
      });
    };
    chipGroup.addEventListener('dragstart', (e) => {
      const chip = e.target.closest('.toggle-chip[data-field]');
      if (!chip) return;
      dragField = chip.dataset.field;
      chip.classList.add('is-dragging');
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', dragField);
    });
    chipGroup.addEventListener('dragover', (e) => {
      if (!dragField) return;
      const target = e.target.closest('.toggle-chip[data-field]');
      if (!target || target.dataset.field === dragField) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const r = target.getBoundingClientRect();
      dropAfter = e.clientY > r.top + r.height / 2;
      chipGroup.querySelectorAll('.toggle-chip').forEach((n) => {
        n.classList.remove('drag-over-top', 'drag-over-bottom');
      });
      target.classList.add(dropAfter ? 'drag-over-bottom' : 'drag-over-top');
    });
    chipGroup.addEventListener('dragleave', (e) => {
      const target = e.target.closest('.toggle-chip[data-field]');
      if (target && !target.contains(e.relatedTarget)) {
        target.classList.remove('drag-over-top', 'drag-over-bottom');
      }
    });
    chipGroup.addEventListener('drop', (e) => {
      if (!dragField) return;
      const target = e.target.closest('.toggle-chip[data-field]');
      const from = dragField;
      const after = dropAfter;
      dragField = null;
      clearFieldDrag();
      if (!target || target.dataset.field === from) return;
      e.preventDefault();
      update((s) => reorderCellFields(s, from, target.dataset.field, after));
    });
    chipGroup.addEventListener('dragend', () => {
      dragField = null;
      clearFieldDrag();
    });
  }

  const seed = document.getElementById('seed');
  if (seed) {
    seed.maxLength = 9;
    seed.addEventListener('change', () => onSeedChange(seed));
    seed.addEventListener('keydown', (e) => { if (e.key === 'Enter') seed.blur(); });
  }

  const regenBtn = document.getElementById('regenerate');
  if (regenBtn) regenBtn.addEventListener('click', reshuffle);

  // Single-page PDF preview for the currently active classroom tab (Step 3).
  const previewBtn = document.getElementById('preview-pdf');
  const previewDialog = document.getElementById('pdf-preview-dialog');
  const previewFrame = document.getElementById('pdf-preview-frame');
  const previewTitle = document.getElementById('pdf-preview-title');
  const previewOpen = document.getElementById('pdf-preview-open');
  const previewClose = document.getElementById('pdf-preview-close');
  if (previewBtn && previewDialog && previewFrame) {
    const cleanupPreview = () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
        previewUrl = null;
      }
      previewFrame.removeAttribute('src');
      if (previewOpen) previewOpen.removeAttribute('href');
    };
    if (previewClose) {
      previewClose.addEventListener('click', () => {
        if (previewDialog.open) previewDialog.close();
      });
    }
    previewDialog.addEventListener('close', cleanupPreview);
    previewDialog.addEventListener('click', (e) => {
      if (e.target !== previewDialog) return;
      const r = previewDialog.getBoundingClientRect();
      const inside = e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (!inside) previewDialog.close();
    });
    previewBtn.addEventListener('click', async () => {
      const s = getState();
      const roomId = s.activeRoom;
      if (!s.plan || !roomId || !s.plan[roomId] || previewBtn.disabled) return;
      closeEditor();
      previewBtn.disabled = true;
      previewBtn.classList.add('busy');
      try {
        const { buildRoomPreviewPdf } = await import('./export-pdf.js');
        const bytes = buildRoomPreviewPdf(s, classrooms, roomId);
        cleanupPreview();
        const blob = new Blob([bytes], { type: 'application/pdf' });
        previewUrl = URL.createObjectURL(blob);
        const heading = t('previewPdfTitle', { room: roomId });
        if (previewTitle) previewTitle.textContent = heading;
        previewFrame.title = heading;
        if (previewOpen) previewOpen.href = previewUrl;
        // Show the modal before setting iframe.src so Chromium initializes the
        // PDF viewer inside a laid-out non-zero iframe box.
        if (!previewDialog.open) previewDialog.showModal();
        previewFrame.src = previewUrl;
      } catch (err) {
        console.error(err);
        showToast(String(err.message || err), true);
      } finally {
        previewBtn.disabled = false;
        previewBtn.classList.remove('busy');
      }
    });
  }

  const multiToggle = document.getElementById('multi-select-toggle');
  if (multiToggle) {
    multiToggle.addEventListener('change', () => {
      multiMode = multiToggle.checked;
    });
  }

  document.querySelectorAll('[data-layout-mode]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const nextMode = btn.dataset.layoutMode;
      const s = getState();
      if (!nextMode || nextMode === s.placementMode) return;
      if (!(await confirmLoseEdits())) return;
      const keepSeed = s.seed || (s.usedSeed != null ? String(s.usedSeed) : '');
      generatePlan(keepSeed, { placementMode: nextMode });
      if (nextMode === 'vertical') {
        const after = getState();
        const missing = after.students.length - placedCount(after);
        if (missing > 0) showToast(t('unplaced', { n: missing }), true);
      }
    });
  });

  if (wrap) {
    wrap.addEventListener('mousedown', (e) => {
      // Prevent browser range text-selection while Shift+clicking a seat range.
      if (e.shiftKey && e.target.closest('.g-seat')) e.preventDefault();
    });
    wrap.addEventListener('click', (e) => {
      if (justDragged) return;
      const seatEl = e.target.closest('.g-seat');
      if (seatEl) {
        onSeatTap(seatEl, e);
      } else if (selectedSeats.length) {
        clearSelection();
      }
    });
    wrap.addEventListener('keydown', (e) => {
      const seatEl = e.target.closest('.g-seat');
      if (!seatEl || (e.key !== 'Enter' && e.key !== ' ')) return;
      e.preventDefault();
      onSeatTap(seatEl, e);
    });
    wrap.addEventListener('dblclick', (e) => {
      const seatEl = e.target.closest('.g-seat');
      if (!seatEl || seatEl.classList.contains('disabled')) return;
      const target = { room: seatEl.dataset.room, seat: Number(seatEl.dataset.seat) };
      // With a seat already picked, the first click of this double-click
      // swapped into this seat; the user meant to edit, so undo that swap.
      if (lastSwap && performance.now() - lastSwap.at < 700
        && lastSwap.to.room === target.room && lastSwap.to.seat === target.seat) {
        swapSeats(lastSwap.to, lastSwap.from);
        if (!lastSwap.wasEdited) set({ planEdited: false });
      }
      lastSwap = null;
      resetSelection();
      applySelection();
      openEditor(target.room, target.seat, seatElement(target)); // re-query: a swap redraws the grid
    });
  }

  const selEdit = document.getElementById('sel-edit');
  if (selEdit) {
    selEdit.addEventListener('click', () => {
      const single = singleSelected();
      if (!single) return;
      const anchor = seatElement(single) || selEdit;
      openEditor(single.room, single.seat, anchor);
    });
  }
  const selColumn = document.getElementById('sel-column');
  if (selColumn) {
    selColumn.addEventListener('click', () => {
      const single = singleSelected();
      if (!single) return;
      selectedRoom = single.room;
      selectedSeats = seatsInColumn(single.room, single.seat);
      selectionAnchor = single.seat;
      applySelection();
    });
  }
  const selClear = document.getElementById('sel-clear');
  if (selClear) {
    selClear.addEventListener('click', () => {
      const single = singleSelected();
      if (!single) return;
      resetSelection();
      closeEditor();
      clearSeat(single.room, single.seat);
    });
  }
  const selCancel = document.getElementById('sel-cancel');
  if (selCancel) selCancel.addEventListener('click', clearSelection);
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && selectedSeats.length && !isEditorOpen() && getState().step === 3) {
      clearSelection();
    }
  });

  initDnd({
    onSwap: (a, b) => {
      resetSelection();
      swapSeats(a, b);
    },
    getDragGroup: (picked) => {
      if (selectedSeats.length > 1 && selectedRoom === picked.room && selectedSeats.includes(picked.seat)) {
        return { room: selectedRoom, seats: selectedSeats.slice(), anchor: picked.seat };
      }
      return null;
    },
    previewGroup: (group, target) => resolveGroupTargets(group.room, group.seats, group.anchor, target.room, target.seat),
    onGroupDrop: (group, target) => {
      const res = resolveGroupTargets(group.room, group.seats, group.anchor, target.room, target.seat);
      if (!res.valid) {
        showToast(t('groupOutOfBounds'), true);
        return;
      }
      resetSelection();
      moveSeatGroup(group.room, group.seats, target.room, res.seats);
    },
    canDropToRoom: (srcRoom, seats, dstRoom) => {
      const s = getState();
      const needed = seats.filter((n) => findEntry(s, srcRoom, n)?.studentIdx != null).length;
      if (!needed) return false;
      const free = (s.plan?.[dstRoom] || []).filter((e) => e.studentIdx == null).length;
      return free >= needed;
    },
    onRoomTabDrop: (srcRoom, seats, dstRoom) => {
      const res = moveStudentsToRoom(srcRoom, seats, dstRoom);
      if (!res.needed) return;
      if (res.moved > 0) {
        clearSelection();
        showToast(t('tabMovedStudents', { n: res.moved, room: dstRoom }));
      } else {
        showToast(t('tabNotEnoughSeats', { room: dstRoom, free: res.free, need: res.needed }), true);
      }
    },
    onDragEnd: () => {
      justDragged = true;
      requestAnimationFrame(() => { justDragged = false; });
    },
  });
  initEdit({ onDone: clearSelection });
}

// Generates a plan from the current settings. `seedValue` '' means random.
export function generatePlan(seedValue, patch = {}) {
  const s = getState();
  const mode = patch.placementMode ?? s.placementMode;
  const { plan, usedSeed } = assign(
    s.students, s.selectedRooms, classrooms.rooms, effectiveCaps(s), seedValue, mode,
  );
  const activeRoom = s.selectedRooms.includes(s.activeRoom) ? s.activeRoom : s.selectedRooms[0];
  resetSelection();
  closeEditor();
  set({ ...patch, plan, usedSeed, activeRoom, planEdited: false });
}

export function ensurePlan() {
  if (getState().plan) return;
  try {
    generatePlan(getState().seed);
  } catch (err) {
    console.error(err);
    showToast(String(err.message || err), true);
  }
}

async function confirmLoseEdits() {
  return !getState().planEdited || askConfirm(t('confirmReshuffle'), t('confirmReshuffleOk'));
}

// A typed seed pins the plan to it; clearing the field un-pins it (the plan
// stays until the next reshuffle).
async function onSeedChange(input) {
  const s = getState();
  const digits = input.value.replace(/\D/g, '');
  if (!input.value.trim()) {
    if (s.seed !== '') set({ seed: '' });
    return;
  }
  if (!digits || (digits === s.seed && Number(digits) === s.usedSeed)) {
    input.value = s.seed;
    return;
  }
  if (!(await confirmLoseEdits())) {
    input.value = s.seed;
    return;
  }
  generatePlan(digits, { seed: digits });
}

// Always a fresh random plan, so a pinned seed is released.
async function reshuffle() {
  if (!getState().plan || !(await confirmLoseEdits())) return;
  generatePlan('', { seed: '' });
}

/* ---------- seat coordinates, single & multi selection ---------- */

function seatColsOf(roomId) {
  const room = classrooms.rooms[roomId];
  return room ? room.columns.filter((c) => c.type !== 'corridor').map((c) => c.letter) : [];
}

function seatCoord(roomId, seatNo) {
  const room = classrooms.rooms[roomId];
  const def = room?.seats.find((s) => s.n === seatNo);
  if (!def) return null;
  const colIdx = seatColsOf(roomId).indexOf(def.col);
  return colIdx === -1 ? null : { colIdx, band: def.band, col: def.col };
}

function seatAt(roomId, colIdx, band) {
  const cols = seatColsOf(roomId);
  const col = cols[colIdx];
  if (!col) return null;
  const def = classrooms.rooms[roomId]?.seats.find((s) => s.col === col && s.band === band);
  return def ? def.n : null;
}

function sortSeatList(roomId, seats) {
  const coords = new Map();
  for (const n of seats) coords.set(n, seatCoord(roomId, n));
  return Array.from(new Set(seats)).sort((a, b) => {
    const ca = coords.get(a);
    const cb = coords.get(b);
    if (!ca || !cb) return a - b;
    return ca.colIdx - cb.colIdx || ca.band - cb.band;
  });
}

function seatsInColumn(roomId, seatNo) {
  const c = seatCoord(roomId, seatNo);
  if (!c) return [seatNo];
  return sortSeatList(
    roomId,
    classrooms.rooms[roomId].seats.filter((s) => s.col === c.col).map((s) => s.n),
  );
}

// Returns all occupied seats in the rectangular range (minCol..maxCol, minBand..maxBand)
// between seatA and seatB inclusive, skipping empty seats.
function occupiedSeatsInRect(roomId, seatA, seatB) {
  const ca = seatCoord(roomId, seatA);
  const cb = seatCoord(roomId, seatB);
  if (!ca || !cb) return [];
  const cols = seatColsOf(roomId);
  const minC = Math.min(ca.colIdx, cb.colIdx);
  const maxC = Math.max(ca.colIdx, cb.colIdx);
  const minB = Math.min(ca.band, cb.band);
  const maxB = Math.max(ca.band, cb.band);
  const s = getState();
  const picked = classrooms.rooms[roomId].seats
    .filter((seat) => {
      const ci = cols.indexOf(seat.col);
      if (ci < minC || ci > maxC || seat.band < minB || seat.band > maxB) return false;
      return findEntry(s, roomId, seat.n)?.studentIdx != null;
    })
    .map((seat) => seat.n);
  return sortSeatList(roomId, picked);
}

// Maps every seat in srcSeats onto dstRoom preserving relative (colIdx, band)
// offsets (skipping corridors). For a full vertical column dropped onto another
// column, gracefully aligns vertically (dBand = 0) if raw dBand would overflow.
function resolveGroupTargets(srcRoom, srcSeats, anchorSeat, dstRoom, targetSeat) {
  const anchor = seatCoord(srcRoom, anchorSeat);
  const target = seatCoord(dstRoom, targetSeat);
  if (!anchor || !target) return { valid: false, seats: [] };

  const tryOffset = (dCol, dBand) => {
    const dst = [];
    for (const n of srcSeats) {
      const c = seatCoord(srcRoom, n);
      if (!c) return null;
      const mapped = seatAt(dstRoom, c.colIdx + dCol, c.band + dBand);
      if (mapped == null) return null;
      dst.push(mapped);
    }
    return dst;
  };

  const dCol = target.colIdx - anchor.colIdx;
  const dBand = target.band - anchor.band;
  const exact = tryOffset(dCol, dBand);
  if (exact) return { valid: true, seats: exact };

  // Full vertical column(s) convenience: align top-to-bottom when dropped onto another column.
  const srcSet = new Set(srcSeats);
  const allSameCol = srcSeats.every((n) => seatCoord(srcRoom, n)?.colIdx === anchor.colIdx);
  const allFullCols = Array.from(new Set(srcSeats.map((n) => seatCoord(srcRoom, n)?.col).filter(Boolean)))
    .every((col) => classrooms.rooms[srcRoom]?.seats.filter((s) => s.col === col).every((s) => srcSet.has(s.n)));
  if ((allSameCol || allFullCols) && dBand !== 0) {
    const aligned = tryOffset(dCol, 0);
    if (aligned) return { valid: true, seats: aligned };
  }
  return { valid: false, seats: [] };
}

function singleSelected() {
  return selectedSeats.length === 1 && selectedRoom
    ? { room: selectedRoom, seat: selectedSeats[0] }
    : null;
}

function resetSelection() {
  selectedRoom = null;
  selectedSeats = [];
  selectionAnchor = null;
}

function seatElement(sel) {
  if (!sel || sel.room !== getState().activeRoom) return null;
  return document.querySelector(`#grid-wrap .g-seat[data-seat="${sel.seat}"]`);
}

function clearSelection() {
  resetSelection();
  applySelection();
}

function onSeatTap(seatEl, event = null) {
  if (seatEl.classList.contains('disabled')) return;
  closeEditor();
  const target = { room: seatEl.dataset.room, seat: Number(seatEl.dataset.seat) };

  // Shift+Click: select all occupied seats in the rectangular range from anchor to target
  // (works even when Multi-select checkbox is off; skips empty seats).
  if (event?.shiftKey) {
    if (selectedRoom === target.room && selectionAnchor != null) {
      const range = occupiedSeatsInRect(target.room, selectionAnchor, target.seat);
      selectedSeats = multiMode
        ? sortSeatList(target.room, [...selectedSeats, ...range])
        : range;
      if (!selectedSeats.length) {
        selectedRoom = null;
        selectionAnchor = null;
      }
    } else {
      // An empty seat can end a range, but cannot start one with Shift.
      if (findEntry(getState(), target.room, target.seat)?.studentIdx == null) return;
      selectedRoom = target.room;
      selectedSeats = [target.seat];
      selectionAnchor = target.seat;
    }
    applySelection();
    return;
  }

  // Active Multi-select mode: add/remove individual seats on normal click.
  if (multiMode) {
    if (selectedRoom !== target.room) {
      selectedRoom = target.room;
      selectedSeats = [target.seat];
    } else if (selectedSeats.includes(target.seat)) {
      selectedSeats = selectedSeats.filter((n) => n !== target.seat);
      if (!selectedSeats.length) selectedRoom = null;
    } else {
      selectedSeats = sortSeatList(target.room, [...selectedSeats, target.seat]);
    }
    selectionAnchor = selectedSeats.length ? target.seat : null;
    applySelection();
    return;
  }

  // Group tap-to-move when 2+ seats are selected (works across rooms too).
  if (selectedSeats.length > 1) {
    if (selectedRoom === target.room && target.seat === selectedSeats[0]) {
      clearSelection();
      return;
    }
    const res = resolveGroupTargets(selectedRoom, selectedSeats, selectedSeats[0], target.room, target.seat);
    if (!res.valid) {
      showToast(t('groupOutOfBounds'), true);
      return;
    }
    const srcRoom = selectedRoom;
    const srcList = selectedSeats.slice();
    resetSelection();
    moveSeatGroup(srcRoom, srcList, target.room, res.seats);
    return;
  }

  // Standard single-seat tap-to-swap (100% preserved).
  const single = singleSelected();
  if (!single) {
    selectedRoom = target.room;
    selectedSeats = [target.seat];
    selectionAnchor = target.seat;
    applySelection();
    return;
  }
  if (single.room === target.room && single.seat === target.seat) {
    clearSelection();
    return;
  }
  const s = getState();
  const a = findEntry(s, single.room, single.seat);
  const b = findEntry(s, target.room, target.seat);
  if (a?.studentIdx == null && b?.studentIdx == null) {
    selectedRoom = target.room;
    selectedSeats = [target.seat];
    selectionAnchor = target.seat;
    applySelection();
    return;
  }
  resetSelection();
  lastSwap = { from: single, to: target, at: performance.now(), wasEdited: s.planEdited };
  swapSeats(single, target);
}

// Selection lives outside the store (it is not worth saving); this redraws
// its highlight and the selection bar without rebuilding the grid.
function applySelection() {
  const s = getState();
  if (selectedRoom) {
    selectedSeats = selectedSeats.filter((n) => findEntry(s, selectedRoom, n));
    if (!selectedSeats.length) resetSelection();
  }

  const wrap = document.getElementById('grid-wrap');
  const hasSelection = selectedSeats.length > 0;
  if (wrap) {
    wrap.classList.toggle('picking', hasSelection && !multiMode);
    const inActiveRoom = selectedRoom === s.activeRoom ? new Set(selectedSeats) : null;
    wrap.querySelectorAll('.g-seat:not(.disabled)').forEach((el) => {
      const isSel = !!(inActiveRoom && inActiveRoom.has(Number(el.dataset.seat)));
      el.classList.toggle('selected', isSel);
      // Allow dragging any seat inside a multi-selection (even empty seats in a block).
      el.draggable = (selectedSeats.length > 1 && isSel) || el.classList.contains('occupied');
    });
  }

  const bar = document.getElementById('sel-bar');
  const text = document.getElementById('sel-text');
  const actions = document.getElementById('sel-actions');
  const editBtn = document.getElementById('sel-edit');
  const colBtn = document.getElementById('sel-column');
  const clearBtn = document.getElementById('sel-clear');
  if (!bar || !text || !actions) return;

  bar.classList.toggle('active', hasSelection);
  actions.hidden = !hasSelection;
  if (!hasSelection) {
    text.textContent = t('selHint');
    return;
  }

  if (selectedSeats.length > 1) {
    text.innerHTML = t('selMulti', { n: selectedSeats.length, room: esc(selectedRoom) });
    if (editBtn) editBtn.hidden = true;
    if (colBtn) colBtn.hidden = true;
    if (clearBtn) clearBtn.hidden = true;
    return;
  }

  const single = singleSelected();
  if (!single) return;
  const entry = findEntry(s, single.room, single.seat);
  if (!entry) return;
  const student = entry.studentIdx != null ? s.students[entry.studentIdx] : null;
  const params = { room: esc(single.room), seat: single.seat };
  text.innerHTML = student
    ? t('selPicked', { ...params, name: esc(`${student.id} ${student.rawName}`) })
    : t('selPickedEmpty', params);
  if (editBtn) editBtn.hidden = false;
  if (colBtn) colBtn.hidden = false;
  const editLabel = document.getElementById('sel-edit-label');
  if (editLabel) editLabel.textContent = t(student ? 'selEdit' : 'selAdd');
  if (clearBtn) clearBtn.hidden = !student;
}

export function renderPlan(s) {
  renderRoomTabs(s);
  renderGrid(s, classrooms);

  const group = document.querySelector('.chip-group');
  if (group) {
    const fullOrder = [...s.cellOrder, ...CELL_KEYS.filter((k) => !s.cellOrder.includes(k))];
    const currentOrder = Array.from(group.querySelectorAll('.toggle-chip[data-field]')).map((n) => n.dataset.field);
    const orderChanged = currentOrder.length !== fullOrder.length
      || fullOrder.some((k, i) => currentOrder[i] !== k);
    for (const key of fullOrder) {
      const chip = group.querySelector(`.toggle-chip[data-field="${key}"]`);
      if (!chip) continue;
      chip.setAttribute('aria-pressed', String(!!s.cellFields[key]));
      if (orderChanged) group.appendChild(chip);
    }
  }

  document.querySelectorAll('[data-layout-mode]').forEach((btn) => {
    const active = btn.dataset.layoutMode === s.placementMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  const seed = document.getElementById('seed');
  if (seed) {
    if (document.activeElement !== seed) seed.value = s.seed;
    seed.placeholder = s.usedSeed != null ? String(s.usedSeed) : '';
  }

  applySelection();
}
