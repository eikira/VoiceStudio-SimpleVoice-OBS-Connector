/* Dark by default, light on request. Shared by the settings page and the popup. The choice is kept in this browser. */
(function () {
  'use strict';
  var KEY = 'vs-theme', root = document.documentElement;
  try { var saved = localStorage.getItem(KEY); if (saved === 'light' || saved === 'dark') root.dataset.theme = saved; } catch (e) { /* the default stays */ }
  document.addEventListener('DOMContentLoaded', function () {
    var b = document.getElementById('theme');
    if (!b) return;
    function label() { b.textContent = root.dataset.theme === 'light' ? 'Switch to dark' : 'Switch to light'; }
    b.addEventListener('click', function () {
      root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
      try { localStorage.setItem(KEY, root.dataset.theme); } catch (e) { /* kept for this visit only */ }
      label();
    });
    label();
  });
})();
