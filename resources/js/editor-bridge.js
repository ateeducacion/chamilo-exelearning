// Relay the editor shortcut. eXeLearning reports project changes over its public protocol.
(function () {
  'use strict';
  var parentOrigin = (window.__EXE_EMBEDDING_CONFIG__ || {}).parentOrigin;
  if (!parentOrigin || window.parent === window) return;

  document.addEventListener('keydown', function (event) {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!event.repeat) window.parent.postMessage({ type: 'SAVE_SHORTCUT' }, parentOrigin);
    }
  }, true);
})();
