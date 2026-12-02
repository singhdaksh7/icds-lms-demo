const { prisma } = require('../config/db');
const { hashPassword, verifyPassword } = require('../lib/password');
const { generateRawToken, hashToken } = require('../lib/tokens');
const { sendPasswordResetEmail } = require('../services/email.service');

// Lazily required to avoid a require-cycle at module-load time (session.js
// only depends on config/env, so this is safe, but keeping it lazy keeps
// this service importable in contexts — e.g. the seed script — that never
// touch sessions at all).
function getSessionStore() {
  return require('../config/session').sessionStore;
}

// Best-effort: destroy every session belonging to this user (via the
// Prisma-backed session store's indexed userId column — see
// src/lib/prismaSessionStore.js), so a password reset can't be undone by an
// attacker who still holds an old session cookie.
async function invalidateUserSessions(userId) {
  const sessionStore = getSessionStore();

  try {
    await sessionStore.destroyUserSessions(userId);
  } catch (err) {
    // Best-effort: a failure here shouldn't block the password reset itself.
    console.error('Failed to invalidate existing sessions after password reset:', err.message);
  }
}

const RESET_TOKEN_TTL_MS = 45 * 60 * 1000; // 45 minutes

class AuthError extends Error {
  constructor(message) {
    super(message);
    this.name = 'AuthError';
  }
}

async function registerStudent({ name, email, password }) {
  const existing = await prisma.user.findUnique({ where: { email } });
  if (existing) {
    throw new AuthError('An account with that email already exists.');
  }

  const passwordHash = await hashPassword(password);

  // Role is always STUDENT for public signup — never accepted from client input.
  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      role: 'STUDENT',
      status: 'ACTIVE',
    },
  });

  return user;
}

async function authenticate({ email, password }) {
  const user = await prisma.user.findUnique({ where: { email } });

  // Same generic error whether the email is unknown or the password is
  // wrong — never reveal which one it was.
  if (!user) {
    throw new AuthError('Invalid email or password.');
  }

  const passwordMatches = await verifyPassword(password, user.passwordHash);
  if (!passwordMatches) {
    throw new AuthError('Invalid email or password.');
  }

  if (user.status !== 'ACTIVE') {
    throw new AuthError('This account is not active. Please contact support.');
  }

  return user;
}

// Creates a fresh single-use token for `user` and expires every earlier
// unused one, so only the newest link in an inbox ever works.
async function issueResetToken(user) {
  const rawToken = generateRawToken();
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + RESET_TOKEN_TTL_MS);

  await prisma.$transaction([
    prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    }),
    prisma.passwordResetToken.create({
      data: {
        userId: user.id,
        token: tokenHash,
        expiresAt,
      },
    }),
  ]);

  return { user, rawToken, expiresAt, expiresInMinutes: RESET_TOKEN_TTL_MS / 60000 };
}

async function requestPasswordReset(email) {
  const user = await prisma.user.findUnique({ where: { email } });

  // Anti-enumeration: always behave the same whether or not the user
  // exists. Only do real work (and only email an existing user) below.
  if (!user || user.status !== 'ACTIVE') {
    return;
  }

  return issueResetToken(user);
}

// Admin-initiated reset: the admin never sees or chooses a password, and the
// link is NOT shown to the admin — it goes only to the student's own email,
// so the admin cannot use it to take over the account. Students only; admin
// accounts recover through their own channel.
async function issueResetForStudent(userId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || user.role !== 'STUDENT') {
    throw new AuthError('Student not found.');
  }
  if (user.status !== 'ACTIVE') {
    throw new AuthError('This account is not active, so no reset link was created.');
  }
  return issueResetToken(user);
}

// Admin re-send of a link they just generated: the raw token is posted back
// by the admin's browser; we verify its hash belongs to THIS student, is
// unused and unexpired, then email it. Nothing new is stored.
async function findActiveResetForStudent(userId, rawToken) {
  if (typeof rawToken !== 'string' || !/^[0-9a-f]{64}$/.test(rawToken)) return null;
  const row = await prisma.passwordResetToken.findUnique({ where: { token: hashToken(rawToken) }, include: { user: true } });
  if (!row || row.userId !== userId || row.usedAt || row.expiresAt < new Date() || row.user.role !== 'STUDENT') return null;
  return { user: row.user, rawToken, expiresAt: row.expiresAt, expiresInMinutes: Math.max(1, Math.round((row.expiresAt - Date.now()) / 60000)) };
}

// Expires a token we created but could not deliver (e.g. SMTP down).
async function revokeResetToken(rawToken) {
  await prisma.passwordResetToken.updateMany({
    where: { token: hashToken(rawToken), usedAt: null },
    data: { usedAt: new Date() },
  });
}

// Authenticated change: `userId` MUST come from the session, never from the
// request. Returns false when the current password is wrong.
async function changePassword({ userId, currentPassword, newPassword }) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user || !(await verifyPassword(currentPassword, user.passwordHash))) {
    return false;
  }

  const passwordHash = await hashPassword(newPassword);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { passwordHash, passwordChangedAt: new Date() } }),
    // A pending reset link must not outlive a password the user just chose.
    prisma.passwordResetToken.updateMany({
      where: { userId: user.id, usedAt: null },
      data: { usedAt: new Date() },
    }),
  ]);

  await invalidateUserSessions(user.id);
  return true;
}

async function resetPassword(rawToken, newPassword) {
  const tokenHash = hashToken(rawToken);

  const tokenRow = await prisma.passwordResetToken.findUnique({
    where: { token: tokenHash },
  });

  if (!tokenRow || tokenRow.usedAt || tokenRow.expiresAt < new Date()) {
    throw new AuthError('This password reset link is invalid or has expired.');
  }

  const passwordHash = await hashPassword(newPassword);

  await prisma.$transaction([
    prisma.user.update({
      where: { id: tokenRow.userId },
      data: { passwordHash, passwordChangedAt: new Date() },
    }),
    prisma.passwordResetToken.update({
      where: { id: tokenRow.id },
      data: { usedAt: new Date() },
    }),
    // Consume any other outstanding reset tokens for this user too, so an
    // older unused link can't still be replayed after a successful reset.
    prisma.passwordResetToken.updateMany({
      where: { userId: tokenRow.userId, usedAt: null },
      data: { usedAt: new Date() },
    }),
  ]);

  await invalidateUserSessions(tokenRow.userId);

  return tokenRow.userId;
}

async function getSafeUserById(id) {
  return prisma.user.findUnique({
    where: { id },
    select: { id: true, name: true, email: true, role: true, status: true },
  });
}

module.exports = {
  AuthError,
  registerStudent,
  authenticate,
  requestPasswordReset,
  issueResetForStudent,
  findActiveResetForStudent,
  revokeResetToken,
  changePassword,
  resetPassword,
  getSafeUserById,
  sendPasswordResetEmail,
};
