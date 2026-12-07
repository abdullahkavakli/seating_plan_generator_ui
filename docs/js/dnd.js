// Drag-and-drop seat exchange within the visible room (mouse only; touch
// screens use tap-to-swap in step-plan.js).
// Supports both single-seat swap/move and multi-seat group move/swap.

let source = null; // {room, seat}
let dragGroup = null; // {room, seats, anchor} when dragging a multi-seat selection

export function initDnd({
  onSwap, getDragGroup, previewGroup, onGroupDrop,
  canDropToRoom, onRoomTabDrop, onDragEnd,
}) {
  const wrap = document.getElementById('grid-wrap');
  const roomTabs = document.getElementById('room-tabs');
  if (!wrap) return;

  const clearTabIndicators = () => {
    roomTabs?.querySelectorAll('.tab-drop-target, .tab-drop-invalid').forEach((el) => {
      el.classList.remove('tab-drop-target', 'tab-drop-invalid');
    });
  };

  const clearIndicators = () => {
    wrap.querySelectorAll('.drop-target, .drop-invalid').forEach((el) => {
      el.classList.remove('drop-target', 'drop-invalid');
    });
    clearTabIndicators();
  };

  wrap.addEventListener('dragstart', (e) => {
    const seat = e.target.closest('.g-seat:not(.disabled)');
    if (!seat) return;
    const picked = { room: seat.dataset.room, seat: Number(seat.dataset.seat) };
    const group = getDragGroup ? getDragGroup(picked) : null;
    if (!group && !seat.classList.contains('occupied')) return;

    source = picked;
    dragGroup = group;
    if (dragGroup) {
      for (const n of dragGroup.seats) {
        wrap.querySelector(`.g-seat[data-seat="${n}"]`)?.classList.add('dragging');
      }
    } else {
      seat.classList.add('dragging');
    }
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', ''); // Firefox needs data to start a drag
  });

  wrap.addEventListener('dragend', () => {
    wrap.querySelectorAll('.dragging').forEach((el) => el.classList.remove('dragging'));
    clearIndicators();
    source = null;
    dragGroup = null;
    if (onDragEnd) onDragEnd();
  });

  wrap.addEventListener('dragover', (e) => {
    const seat = e.target.closest('.g-seat');
    if (!seat || seat.classList.contains('disabled') || !source) return;
    const target = { room: seat.dataset.room, seat: Number(seat.dataset.seat) };
    if (target.room === source.room && target.seat === source.seat) {
      clearIndicators();
      return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    clearIndicators();

    if (dragGroup && previewGroup) {
      const res = previewGroup(dragGroup, target);
      if (res.valid) {
        for (const n of res.seats) {
          wrap.querySelector(`.g-seat[data-seat="${n}"]`)?.classList.add('drop-target');
        }
      } else {
        seat.classList.add('drop-invalid');
      }
    } else {
      seat.classList.add('drop-target');
    }
  });

  wrap.addEventListener('dragleave', (e) => {
    if (!wrap.contains(e.relatedTarget)) clearIndicators();
  });

  wrap.addEventListener('drop', (e) => {
    const seat = e.target.closest('.g-seat');
    if (!seat || !source) return;
    e.preventDefault();
    const target = { room: seat.dataset.room, seat: Number(seat.dataset.seat) };
    const src = source;
    const grp = dragGroup;
    source = null;
    dragGroup = null;
    clearIndicators();
    if (src.room === target.room && src.seat === target.seat) return;
    if (grp && onGroupDrop) onGroupDrop(grp, target);
    else onSwap(src, target);
  });

  if (roomTabs) {
    roomTabs.addEventListener('dragover', (e) => {
      const tab = e.target.closest('.room-tab[data-room-tab]');
      if (!source || !tab) {
        clearTabIndicators();
        return;
      }
      const dstRoom = tab.dataset.roomTab;
      if (!dstRoom || dstRoom === source.room) {
        clearTabIndicators();
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      clearTabIndicators();
      const seats = dragGroup ? dragGroup.seats : [source.seat];
      const ok = canDropToRoom ? canDropToRoom(source.room, seats, dstRoom) : true;
      tab.classList.add(ok ? 'tab-drop-target' : 'tab-drop-invalid');
    });

    roomTabs.addEventListener('dragleave', (e) => {
      if (!roomTabs.contains(e.relatedTarget)) clearTabIndicators();
    });

    roomTabs.addEventListener('drop', (e) => {
      const tab = e.target.closest('.room-tab[data-room-tab]');
      if (!source || !tab) return;
      const dstRoom = tab.dataset.roomTab;
      if (!dstRoom || dstRoom === source.room) return;
      e.preventDefault();
      const srcRoom = source.room;
      const seats = dragGroup ? dragGroup.seats.slice() : [source.seat];
      source = null;
      dragGroup = null;
      wrap.querySelectorAll('.dragging').forEach((el) => el.classList.remove('dragging'));
      clearIndicators();
      if (onRoomTabDrop) onRoomTabDrop(srcRoom, seats, dstRoom);
    });
  }
}
