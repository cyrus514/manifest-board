// Runs before the first paint, so a saved day or night choice never flashes.
(() => {
  try {
    const saved = localStorage.getItem('manifest-theme');
    if (saved === 'day' || saved === 'night') document.documentElement.dataset.theme = saved;
  } catch { /* no storage: follow the system */ }
})();
