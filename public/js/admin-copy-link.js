/* "Copy Link" for the admin reset-link panel. */
(function () {
  'use strict';
  var btn = document.getElementById('copy-reset-link');
  if (!btn) return;
  btn.addEventListener('click', function () {
    var input = document.getElementById(btn.getAttribute('data-copy-target'));
    if (!input) return;
    function done() { btn.textContent = 'Copied \u2713'; setTimeout(function () { btn.textContent = 'Copy Link'; }, 2500); }
    input.focus(); input.select();
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard.writeText(input.value).then(done, function () { document.execCommand('copy'); done(); });
    } else { document.execCommand('copy'); done(); }
  });
})();
