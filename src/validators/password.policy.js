// One password policy for every "choose a new password" flow (account
// security page and reset-link page), so they cannot drift apart.
const PASSWORD_MIN_LENGTH = 12;
const PASSWORD_MAX_LENGTH = 128; // bcrypt only uses the first 72 bytes; cap abuse

function checkNewPassword(password, confirmPassword, { currentPassword } = {}) {
  const errors = [];
  const pw = typeof password === 'string' ? password : '';
  if (pw.length < PASSWORD_MIN_LENGTH) errors.push(`Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`);
  if (pw.length > PASSWORD_MAX_LENGTH) errors.push(`Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`);
  if (pw !== confirmPassword) errors.push('Passwords do not match.');
  if (typeof currentPassword === 'string' && currentPassword && pw === currentPassword) {
    errors.push('New password must be different from your current password.');
  }
  return errors;
}

module.exports = { PASSWORD_MIN_LENGTH, PASSWORD_MAX_LENGTH, checkNewPassword };
