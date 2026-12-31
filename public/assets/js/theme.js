/* Light and dark mode for the home page, TA app and instructor app. Loaded in
   <head> without defer, so the saved mode applies before the first paint. The
   board keeps its own setting, because the projector has different needs. */
(function (window, document) {
  'use strict';
  var KEY = 'lb.mode';
  var root = document.documentElement;
  try {
    var saved = window.localStorage.getItem(KEY);
    if (saved === 'light' || saved === 'dark') { root.dataset.theme = saved; }
  } catch (e) { /* storage blocked: the default mode stays */ }

  document.addEventListener('DOMContentLoaded', function () {
    var buttons = document.querySelectorAll('[data-theme-toggle]');
    function label() {
      buttons.forEach(function (b) {
        b.textContent = root.dataset.theme === 'dark' ? 'Light mode' : 'Dark mode';
      });
    }
    buttons.forEach(function (b) {
      b.addEventListener('click', function () {
        root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
        try { window.localStorage.setItem(KEY, root.dataset.theme); } catch (e) { /* not saved */ }
        label();
      });
    });
    label();
  });
})(window, document);
