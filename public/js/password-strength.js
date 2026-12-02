/* Password guidance for /student/security. Advisory only: the server
 * enforces the real policy (src/validators/password.policy.js). */
(function () {
  'use strict';
  var form = document.getElementById('password-form');
  if (!form) return;
  var cur = form.elements.currentPassword || { value: '', addEventListener: function () {}, type: '' };
  var np = form.elements.newPassword || form.elements.password;
  var cf = form.elements.confirmPassword;
  var meter = document.getElementById('pw-meter');
  var label = document.getElementById('pw-strength');
  var show = document.getElementById('pw-show');
  var MIN = 12;

  function score(pw) {
    if (!pw) return 0;
    var s = 0;
    if (pw.length >= MIN) s += 1;
    if (pw.length >= 16) s += 1;
    if (pw.length >= 20) s += 1;
    var classes = (/[a-z]/.test(pw) ? 1 : 0) + (/[A-Z]/.test(pw) ? 1 : 0) + (/\d/.test(pw) ? 1 : 0) + (/[^A-Za-z0-9]/.test(pw) ? 1 : 0);
    if (classes >= 3) s += 1;
    if (/(.)\1{3,}/.test(pw) || /^(?:password|qwerty|123456|abcdef)/i.test(pw)) s -= 2;
    if (pw.length < MIN) s = Math.min(s, 1);
    return Math.max(0, Math.min(4, s));
  }

  var NAMES = ['Too weak', 'Weak', 'Fair', 'Good', 'Strong'];
  var COLORS = ['bg-danger', 'bg-danger', 'bg-warning', 'bg-success', 'bg-success'];

  function setRule(rule, ok) {
    var li = document.querySelector('[data-rule="' + rule + '"]');
    if (!li) return;
    li.style.color = ok ? '#198754' : '';
    li.setAttribute('data-ok', ok ? '1' : '0');
  }

  function update() {
    var pw = np.value;
    var s = score(pw);
    meter.style.width = (pw ? (s + 1) * 20 : 0) + '%';
    meter.className = 'progress-bar ' + COLORS[s];
    label.textContent = pw ? 'Strength: ' + NAMES[s] : 'Strength: enter a password';
    setRule('length', pw.length >= MIN);
    setRule('match', pw.length > 0 && pw === cf.value);
    setRule('different', pw.length > 0 && pw !== cur.value);
  }

  [cur, np, cf].forEach(function (el) { el.addEventListener('input', update); });
  show.addEventListener('change', function () {
    var t = show.checked ? 'text' : 'password';
    [cur, np, cf].forEach(function (el) { el.type = t; });
  });
  update();
})();
