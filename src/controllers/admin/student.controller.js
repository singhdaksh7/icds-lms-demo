const adminService = require('../../services/admin.service');
const enrollmentService = require('../../services/enrollment.service');
const { parsePage } = require('../../lib/pagination');
const authService = require('../../services/auth.service');
const emailService = require('../../services/email.service');
const { absoluteUrl } = require('../../lib/seo');
const { prisma } = require('../../config/db');

async function listStudents(req, res, next) {
  try {
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const page = parsePage(req.query.page);

    const { students, pagination } = await adminService.listStudentsAdmin({ q, page });

    const pageUrl = (targetPage) => {
      const params = new URLSearchParams();
      if (q) params.set('q', q);
      if (targetPage > 1) params.set('page', String(targetPage));
      const qs = params.toString();
      return `/admin/students${qs ? `?${qs}` : ''}`;
    };

    res.render('admin/students/list', {
      pageTitle: 'Students | Admin',
      metaDescription: 'Admin student management.',
      students,
      pagination,
      pageUrl,
      q,
    });
  } catch (err) {
    next(err);
  }
}

async function loadDetail(id) {
  const student = await adminService.getStudentDetailAdmin(id);
  if (!student) return null;
  const publishedCourses = await prisma.course.findMany({
    where: { status: 'PUBLISHED' },
    select: { id: true, title: true },
    orderBy: { title: 'asc' },
  });
  const enrolled = new Set(student.enrollments.filter((e) => e.status === 'ACTIVE').map((e) => e.courseId));
  return { student, enrollableCourses: publishedCourses.filter((c) => !enrolled.has(c.id)) };
}

function renderDetail(res, detail, extra = {}) {
  return res.render('admin/students/detail', {
    pageTitle: `${detail.student.name} | Admin`,
    metaDescription: 'Student detail.',
    student: detail.student,
    enrollableCourses: detail.enrollableCourses,
    generated: null,
    emailError: null,
    ...extra,
  });
}

async function getStudentDetail(req, res, next) {
  try {
    const detail = await loadDetail(parseInt(req.params.id, 10));
    if (!detail) {
      req.flashError('Student not found.');
      return res.redirect('/admin/students');
    }
    renderDetail(res, detail);
  } catch (err) {
    next(err);
  }
}

const detailUrl = (req) => `/admin/students/${parseInt(req.params.id, 10) || ''}`;

// POST /admin/users/:id/password-reset-link
// Generates the link and shows it ONCE, straight in this response. It is
// deliberately not redirected/flashed: sessions live in the database, and the
// raw token must never be stored. A refresh/GET never shows it again.
async function generateResetLink(req, res, next) {
  try {
    const studentId = parseInt(req.params.id, 10);
    const result = Number.isInteger(studentId) ? await authService.issueResetForStudent(studentId) : null;
    if (!result) { req.flashError('Student not found.'); return res.redirect('/admin/students'); }
    console.log(`[audit] PASSWORD_RESET_LINK_GENERATED admin=${req.currentUser.id} target=${studentId} at=${new Date().toISOString()}`);
    const detail = await loadDetail(studentId);
    res.set('Cache-Control', 'no-store');
    renderDetail(res, detail, {
      generated: { url: absoluteUrl(req, `/reset-password/${result.rawToken}`), token: result.rawToken, expiresAt: result.expiresAt },
    });
  } catch (err) {
    if (err instanceof authService.AuthError) { req.flashError(err.message); return res.redirect(detailUrl(req)); }
    next(err);
  }
}

// POST /admin/users/:id/send-password-reset
// With a posted `token` (from the generated-link panel) it emails THAT link;
// without one it generates a fresh link and emails it without showing it.
async function sendPasswordReset(req, res, next) {
  try {
    const studentId = parseInt(req.params.id, 10);
    if (!Number.isInteger(studentId)) { req.flashError('Student not found.'); return res.redirect('/admin/students'); }

    const posted = typeof req.body.token === 'string' && req.body.token ? req.body.token : null;
    let result = posted ? await authService.findActiveResetForStudent(studentId, posted) : null;
    if (posted && !result) {
      req.flashError('That reset link is no longer active. Generate a new one.');
      return res.redirect(detailUrl(req));
    }
    const fresh = !result;
    if (fresh) result = await authService.issueResetForStudent(studentId);

    const resetUrl = absoluteUrl(req, `/reset-password/${result.rawToken}`);
    const sent = await emailService.sendPasswordResetEmail(result.user.email, resetUrl, {
      expiresInMinutes: result.expiresInMinutes,
      adminInitiated: true,
      studentName: result.user.name,
    });

    if (!sent || !sent.sent) {
      if (!fresh) {
        // The admin still holds this link; keep it and show the failure next to it.
        const detail = await loadDetail(studentId);
        res.set('Cache-Control', 'no-store');
        return renderDetail(res, detail, {
          generated: { url: resetUrl, token: result.rawToken, expiresAt: result.expiresAt },
          emailError: 'The email could not be sent (check Email Settings). You can still copy the link above.',
        });
      }
      await authService.revokeResetToken(result.rawToken); // nobody holds it
      req.flashError('The reset email could not be sent (check Email Settings), so no link was created. Use "Generate Reset Link" instead.');
      return res.redirect(detailUrl(req));
    }

    console.log(`[audit] PASSWORD_RESET_EMAIL_SENT admin=${req.currentUser.id} target=${studentId} at=${new Date().toISOString()}`);
    req.flashSuccess(`Reset email sent to ${result.user.email}. The link works once and expires in ${result.expiresInMinutes} minutes.`);
    res.redirect(detailUrl(req));
  } catch (err) {
    if (err instanceof authService.AuthError) { req.flashError(err.message); return res.redirect(detailUrl(req)); }
    next(err);
  }
}

async function enrollStudent(req, res, next) {
  try {
    const studentId = parseInt(req.params.id, 10);
    const courseId = parseInt(req.body.courseId, 10);

    if (!Number.isInteger(courseId)) {
      req.flashError('Please choose a valid course.');
      return res.redirect(`/admin/students/${studentId}`);
    }

    await enrollmentService.enrollStudentManually(studentId, courseId);
    req.flashSuccess('Student enrolled successfully.');
  } catch (err) {
    if (err instanceof enrollmentService.EnrollmentError) {
      req.flashError(err.message);
    } else {
      return next(err);
    }
  }
  res.redirect(`/admin/students/${req.params.id}`);
}

async function unenrollStudent(req, res, next) {
  try {
    const studentId = parseInt(req.params.id, 10);
    const courseId = parseInt(req.body.courseId, 10);

    if (!Number.isInteger(courseId)) {
      req.flashError('Please choose a valid course.');
      return res.redirect(`/admin/students/${studentId}`);
    }

    await enrollmentService.cancelEnrollment(studentId, courseId);
    req.flashSuccess('Enrollment cancelled.');
  } catch (err) {
    if (err instanceof enrollmentService.EnrollmentError) {
      req.flashError(err.message);
    } else {
      return next(err);
    }
  }
  res.redirect(`/admin/students/${req.params.id}`);
}

module.exports = {
  sendPasswordReset, generateResetLink, listStudents, getStudentDetail, enrollStudent, unenrollStudent };
