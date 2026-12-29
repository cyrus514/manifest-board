// The three lines at the top right: one button, and the list it drops down. What a row does is set where the row is made (app.js).
export function createMenu({ button, menu }) {
  const rows = () => [...menu.querySelectorAll('[role="menuitem"]')];

  function open() {
    menu.hidden = false; menu.scrollTop = 0; button.setAttribute('aria-expanded', 'true');
  }
  /** The focus goes back to the three lines, unless the person went elsewhere. */
  function close({ away = false } = {}) {
    if (menu.hidden) return;
    const mine = menu.contains(document.activeElement) || document.activeElement === document.body;
    menu.hidden = true; button.setAttribute('aria-expanded', 'false');
    if (mine && !away) button.focus({ preventScroll: true });
  }
  function go(to) { const all = rows(); all[(to + all.length) % all.length].focus({ preventScroll: true }); }

  // A press with the keyboard has no count. Then the first row is ready to be chosen. With the mouse nothing is marked yet.
  button.addEventListener('click', (event) => { if (!menu.hidden) { close(); return; } open(); if (event.detail) menu.focus({ preventScroll: true }); else go(0); });
  button.addEventListener('keydown', (event) => { if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return; event.preventDefault(); event.stopPropagation(); open(); go(event.key === 'ArrowDown' ? 0 : -1); });
  // The menu goes first and then the row does its work, which may take the focus or draw the row anew.
  menu.addEventListener('click', (event) => { if (event.target.closest('[role="menuitem"]')) close(); }, true);
  menu.addEventListener('keydown', (event) => {
    if (event.key === 'Tab') { close(); return; } // and on from the three lines
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    event.stopPropagation(); // a letter here picks no drawing tool
    const at = rows().indexOf(document.activeElement);
    const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: -1 }[event.key];
    if (to !== undefined) { event.preventDefault(); go(to); } else if (event.key === 'Escape') { event.preventDefault(); close(); }
  });
  // Anywhere else puts it away: a press on the page, a press in an app on the board or in another window, a pop-up that takes the keys.
  addEventListener('pointerdown', (event) => { if (!menu.contains(event.target) && !button.contains(event.target)) close({ away: true }); }, true);
  addEventListener('blur', () => close({ away: true }));
  menu.addEventListener('focusout', ({ relatedTarget: to }) => { if (to && to !== button && !menu.contains(to)) close({ away: true }); });
  return { close };
}
