import express from 'express';
import cors from 'cors';
import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import db, { initDb } from './db.js';

const app = express();
const PORT = Number(process.env.PORT || 3000);
const JWT_SECRET = process.env.JWT_SECRET || 'campus-secret';
const CREDIT_LIMIT = Number(process.env.CREDIT_LIMIT || 30);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

initDb();

app.use(cors());
app.use(express.json());
app.use((req, _res, next) => {
  req.requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  next();
});

function sendError(res, status, message) {
  return res.status(status).json({ error: message });
}

function logAudit(actorUserId, action, targetType, targetId, beforeObj, afterObj) {
  db.prepare(
    `INSERT INTO audit_logs (actor_user_id, action, target_type, target_id, before_json, after_json)
     VALUES (?, ?, ?, ?, ?, ?)`,
  ).run(
    actorUserId || null,
    action,
    targetType,
    targetId ? String(targetId) : null,
    beforeObj ? JSON.stringify(beforeObj) : null,
    afterObj ? JSON.stringify(afterObj) : null,
  );
}

function authRequired(req, res, next) {
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (!token) return sendError(res, 401, 'Missing token');
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    const user = db.prepare('SELECT id, username, role, name, email FROM users WHERE id=?').get(decoded.userId);
    if (!user) return sendError(res, 401, 'Invalid token user');
    req.user = user;
    next();
  } catch {
    return sendError(res, 401, 'Invalid token');
  }
}

function requireRole(...roles) {
  return (req, res, next) => {
    if (!req.user) return sendError(res, 401, 'Unauthorized');
    if (!roles.includes(req.user.role)) return sendError(res, 403, 'Forbidden');
    next();
  };
}

function getTeacherByUser(userId) {
  return db.prepare('SELECT * FROM teachers WHERE user_id=?').get(userId);
}

function getStudentByUser(userId) {
  return db.prepare('SELECT * FROM students WHERE user_id=?').get(userId);
}

app.post('/api/auth/login', (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) return sendError(res, 400, 'username and password are required');

  const user = db.prepare('SELECT * FROM users WHERE username=?').get(username);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return sendError(res, 401, 'Invalid credentials');
  }
  const token = jwt.sign({ userId: user.id, role: user.role }, JWT_SECRET, { expiresIn: '12h' });
  return res.json({
    token,
    user: { id: user.id, username: user.username, role: user.role, name: user.name, email: user.email },
  });
});

app.get('/api/profile', authRequired, (req, res) => {
  res.json(req.user);
});

app.put('/api/profile', authRequired, (req, res) => {
  const { name, email } = req.body || {};
  if (!name && !email) return sendError(res, 400, 'name or email required');
  const before = db.prepare('SELECT id, username, role, name, email FROM users WHERE id=?').get(req.user.id);
  db.prepare('UPDATE users SET name=COALESCE(?, name), email=COALESCE(?, email) WHERE id=?').run(
    name || null,
    email || null,
    req.user.id,
  );
  const after = db.prepare('SELECT id, username, role, name, email FROM users WHERE id=?').get(req.user.id);
  logAudit(req.user.id, 'profile.update', 'user', req.user.id, before, after);
  res.json(after);
});

app.get('/api/dashboard', authRequired, requireRole('admin'), (_req, res) => {
  const students = db.prepare('SELECT COUNT(*) as c FROM students').get().c;
  const teachers = db.prepare('SELECT COUNT(*) as c FROM teachers').get().c;
  const courses = db.prepare('SELECT COUNT(*) as c FROM courses').get().c;
  const classes = db.prepare('SELECT COUNT(*) as c FROM classes').get().c;
  res.json({ students, teachers, courses, classes });
});

app.get('/api/teachers', authRequired, requireRole('admin'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT t.id, t.staff_no, t.department, u.id as user_id, u.username, u.name, u.email
       FROM teachers t JOIN users u ON u.id=t.user_id ORDER BY t.id`,
    )
    .all();
  res.json(rows);
});

app.post('/api/teachers', authRequired, requireRole('admin'), (req, res) => {
  const { username, password, name, email, staff_no, department } = req.body || {};
  if (!username || !password || !name || !staff_no) {
    return sendError(res, 400, 'username,password,name,staff_no required');
  }
  try {
    const result = db.transaction(() => {
      const hash = bcrypt.hashSync(password, 10);
      const userInfo = db
        .prepare('INSERT INTO users (username,password_hash,role,name,email) VALUES (?,?,?,?,?)')
        .run(username, hash, 'teacher', name, email || null);
      const teacherInfo = db
        .prepare('INSERT INTO teachers (user_id,staff_no,department) VALUES (?,?,?)')
        .run(userInfo.lastInsertRowid, staff_no, department || null);
      const created = db
        .prepare(
          `SELECT t.id, t.staff_no, t.department, u.id as user_id, u.username, u.name, u.email
           FROM teachers t JOIN users u ON u.id=t.user_id WHERE t.id=?`,
        )
        .get(teacherInfo.lastInsertRowid);
      logAudit(req.user.id, 'teacher.create', 'teacher', created.id, null, created);
      return created;
    })();
    res.status(201).json(result);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/teachers/:id', authRequired, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db
    .prepare(
      `SELECT t.id, t.staff_no, t.department, u.id as user_id, u.username, u.name, u.email
       FROM teachers t JOIN users u ON u.id=t.user_id WHERE t.id=?`,
    )
    .get(id);
  if (!existing) return sendError(res, 404, 'teacher not found');
  const { name, email, department } = req.body || {};
  db.transaction(() => {
    db.prepare('UPDATE users SET name=COALESCE(?,name), email=COALESCE(?,email) WHERE id=?').run(
      name || null,
      email || null,
      existing.user_id,
    );
    db.prepare('UPDATE teachers SET department=COALESCE(?,department) WHERE id=?').run(department || null, id);
  })();
  const after = db
    .prepare(
      `SELECT t.id, t.staff_no, t.department, u.id as user_id, u.username, u.name, u.email
       FROM teachers t JOIN users u ON u.id=t.user_id WHERE t.id=?`,
    )
    .get(id);
  logAudit(req.user.id, 'teacher.update', 'teacher', id, existing, after);
  res.json(after);
});

app.delete('/api/teachers/:id', authRequired, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM teachers WHERE id=?').get(id);
  if (!existing) return sendError(res, 404, 'teacher not found');
  db.transaction(() => {
    db.prepare('DELETE FROM users WHERE id=?').run(existing.user_id);
  })();
  logAudit(req.user.id, 'teacher.delete', 'teacher', id, existing, null);
  res.json({ message: 'deleted' });
});

app.get('/api/students', authRequired, requireRole('admin'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT s.id, s.student_no, s.grade, s.class_name, u.id as user_id, u.username, u.name, u.email
       FROM students s JOIN users u ON u.id=s.user_id ORDER BY s.id`,
    )
    .all();
  res.json(rows);
});

app.post('/api/students', authRequired, requireRole('admin'), (req, res) => {
  const { username, password, name, email, student_no, grade, class_name } = req.body || {};
  if (!username || !password || !name || !student_no) {
    return sendError(res, 400, 'username,password,name,student_no required');
  }
  try {
    const created = db.transaction(() => {
      const hash = bcrypt.hashSync(password, 10);
      const userInfo = db
        .prepare('INSERT INTO users (username,password_hash,role,name,email) VALUES (?,?,?,?,?)')
        .run(username, hash, 'student', name, email || null);
      const studentInfo = db
        .prepare('INSERT INTO students (user_id,student_no,grade,class_name) VALUES (?,?,?,?)')
        .run(userInfo.lastInsertRowid, student_no, grade || null, class_name || null);
      const row = db
        .prepare(
          `SELECT s.id, s.student_no, s.grade, s.class_name, u.id as user_id, u.username, u.name, u.email
           FROM students s JOIN users u ON u.id=s.user_id WHERE s.id=?`,
        )
        .get(studentInfo.lastInsertRowid);
      logAudit(req.user.id, 'student.create', 'student', row.id, null, row);
      return row;
    })();
    res.status(201).json(created);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/students/:id', authRequired, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db
    .prepare(
      `SELECT s.id, s.student_no, s.grade, s.class_name, u.id as user_id, u.username, u.name, u.email
       FROM students s JOIN users u ON u.id=s.user_id WHERE s.id=?`,
    )
    .get(id);
  if (!existing) return sendError(res, 404, 'student not found');
  const { name, email, grade, class_name } = req.body || {};
  db.transaction(() => {
    db.prepare('UPDATE users SET name=COALESCE(?,name), email=COALESCE(?,email) WHERE id=?').run(
      name || null,
      email || null,
      existing.user_id,
    );
    db.prepare('UPDATE students SET grade=COALESCE(?,grade), class_name=COALESCE(?,class_name) WHERE id=?').run(
      grade || null,
      class_name || null,
      id,
    );
  })();
  const after = db
    .prepare(
      `SELECT s.id, s.student_no, s.grade, s.class_name, u.id as user_id, u.username, u.name, u.email
       FROM students s JOIN users u ON u.id=s.user_id WHERE s.id=?`,
    )
    .get(id);
  logAudit(req.user.id, 'student.update', 'student', id, existing, after);
  res.json(after);
});

app.delete('/api/students/:id', authRequired, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM students WHERE id=?').get(id);
  if (!existing) return sendError(res, 404, 'student not found');
  db.transaction(() => {
    db.prepare('DELETE FROM users WHERE id=?').run(existing.user_id);
  })();
  logAudit(req.user.id, 'student.delete', 'student', id, existing, null);
  res.json({ message: 'deleted' });
});

app.get('/api/courses', authRequired, (_req, res) => {
  const rows = db.prepare('SELECT * FROM courses ORDER BY id').all();
  res.json(rows);
});

app.post('/api/courses', authRequired, requireRole('admin'), (req, res) => {
  const { code, name, credits, description } = req.body || {};
  if (!code || !name || !credits) return sendError(res, 400, 'code,name,credits required');
  try {
    const info = db
      .prepare('INSERT INTO courses (code,name,credits,description) VALUES (?,?,?,?)')
      .run(code, name, Number(credits), description || null);
    const row = db.prepare('SELECT * FROM courses WHERE id=?').get(info.lastInsertRowid);
    logAudit(req.user.id, 'course.create', 'course', row.id, null, row);
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/courses/:id', authRequired, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM courses WHERE id=?').get(id);
  if (!existing) return sendError(res, 404, 'course not found');
  const { code, name, credits, description } = req.body || {};
  db.prepare(
    `UPDATE courses
     SET code=COALESCE(?,code), name=COALESCE(?,name), credits=COALESCE(?,credits), description=COALESCE(?,description)
     WHERE id=?`,
  ).run(code || null, name || null, credits !== undefined ? Number(credits) : null, description || null, id);
  const after = db.prepare('SELECT * FROM courses WHERE id=?').get(id);
  logAudit(req.user.id, 'course.update', 'course', id, existing, after);
  res.json(after);
});

app.delete('/api/courses/:id', authRequired, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM courses WHERE id=?').get(id);
  if (!existing) return sendError(res, 404, 'course not found');
  db.prepare('DELETE FROM courses WHERE id=?').run(id);
  logAudit(req.user.id, 'course.delete', 'course', id, existing, null);
  res.json({ message: 'deleted' });
});

app.get('/api/classes', authRequired, (req, res) => {
  const { semester } = req.query;
  let query = `
    SELECT cl.id, cl.course_id, cl.teacher_id, cl.semester, cl.schedule, cl.capacity,
           c.code as course_code, c.name as course_name, c.credits,
           u.name as teacher_name, t.staff_no
    FROM classes cl
    JOIN courses c ON c.id=cl.course_id
    JOIN teachers t ON t.id=cl.teacher_id
    JOIN users u ON u.id=t.user_id
  `;
  const params = [];
  if (semester) {
    query += ' WHERE cl.semester=?';
    params.push(semester);
  }
  query += ' ORDER BY cl.id';
  const rows = db.prepare(query).all(...params);
  res.json(rows);
});

app.post('/api/classes', authRequired, requireRole('admin'), (req, res) => {
  const { course_id, teacher_id, semester, schedule, capacity } = req.body || {};
  if (!course_id || !teacher_id || !semester) return sendError(res, 400, 'course_id,teacher_id,semester required');
  try {
    const info = db
      .prepare('INSERT INTO classes (course_id,teacher_id,semester,schedule,capacity) VALUES (?,?,?,?,?)')
      .run(Number(course_id), Number(teacher_id), semester, schedule || null, Number(capacity || 30));
    const row = db.prepare('SELECT * FROM classes WHERE id=?').get(info.lastInsertRowid);
    logAudit(req.user.id, 'class.create', 'class', row.id, null, row);
    res.status(201).json(row);
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.put('/api/classes/:id', authRequired, requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM classes WHERE id=?').get(id);
  if (!existing) return sendError(res, 404, 'class not found');
  const { teacher_id, semester, schedule, capacity } = req.body || {};
  db.prepare(
    `UPDATE classes
     SET teacher_id=COALESCE(?,teacher_id), semester=COALESCE(?,semester), schedule=COALESCE(?,schedule), capacity=COALESCE(?,capacity)
     WHERE id=?`,
  ).run(
    teacher_id !== undefined ? Number(teacher_id) : null,
    semester || null,
    schedule || null,
    capacity !== undefined ? Number(capacity) : null,
    id,
  );
  const after = db.prepare('SELECT * FROM classes WHERE id=?').get(id);
  logAudit(req.user.id, 'class.update', 'class', id, existing, after);
  res.json(after);
});

app.get('/api/teacher/classes', authRequired, requireRole('teacher'), (req, res) => {
  const teacher = getTeacherByUser(req.user.id);
  if (!teacher) return sendError(res, 404, 'teacher profile not found');
  const rows = db
    .prepare(
      `SELECT cl.id, cl.semester, cl.schedule, cl.capacity, c.code as course_code, c.name as course_name, c.credits
       FROM classes cl JOIN courses c ON c.id=cl.course_id
       WHERE cl.teacher_id=? ORDER BY cl.id`,
    )
    .all(teacher.id);
  res.json(rows);
});

app.get('/api/teacher/classes/:classId/students', authRequired, requireRole('teacher'), (req, res) => {
  const classId = Number(req.params.classId);
  const teacher = getTeacherByUser(req.user.id);
  if (!teacher) return sendError(res, 404, 'teacher profile not found');
  const cls = db.prepare('SELECT * FROM classes WHERE id=?').get(classId);
  if (!cls) return sendError(res, 404, 'class not found');
  if (cls.teacher_id !== teacher.id) return sendError(res, 403, 'Forbidden');

  const rows = db
    .prepare(
      `SELECT e.id as enrollment_id, s.id as student_id, s.student_no, u.name, u.email,
              g.score
       FROM enrollments e
       JOIN students s ON s.id=e.student_id
       JOIN users u ON u.id=s.user_id
       LEFT JOIN grades g ON g.enrollment_id=e.id
       WHERE e.class_id=? ORDER BY s.id`,
    )
    .all(classId);
  res.json(rows);
});

app.post('/api/enrollments', authRequired, requireRole('student'), (req, res) => {
  const { class_id } = req.body || {};
  if (!class_id) return sendError(res, 400, 'class_id required');
  const student = getStudentByUser(req.user.id);
  if (!student) return sendError(res, 404, 'student profile not found');

  try {
    const row = db.transaction(() => {
      const cls = db
        .prepare(
          `SELECT cl.*, c.credits FROM classes cl
           JOIN courses c ON c.id=cl.course_id
           WHERE cl.id=?`,
        )
        .get(Number(class_id));
      if (!cls) throw new Error('class not found');

      const count = db.prepare('SELECT COUNT(*) as c FROM enrollments WHERE class_id=?').get(cls.id).c;
      if (count >= cls.capacity) throw new Error('class is full');

      const currentCredits = db
        .prepare(
          `SELECT COALESCE(SUM(c.credits),0) as total
           FROM enrollments e
           JOIN classes cl ON cl.id=e.class_id
           JOIN courses c ON c.id=cl.course_id
           WHERE e.student_id=? AND cl.semester=?`,
        )
        .get(student.id, cls.semester).total;
      if (currentCredits + cls.credits > CREDIT_LIMIT) {
        throw new Error(`credit limit exceeded (${CREDIT_LIMIT})`);
      }

      const info = db.prepare('INSERT INTO enrollments (class_id, student_id) VALUES (?,?)').run(cls.id, student.id);
      const created = db.prepare('SELECT * FROM enrollments WHERE id=?').get(info.lastInsertRowid);
      logAudit(req.user.id, 'enrollment.create', 'enrollment', created.id, null, created);
      return created;
    })();
    res.status(201).json(row);
  } catch (err) {
    const message = err.message || 'enrollment failed';
    if (message.includes('UNIQUE')) return sendError(res, 409, 'already enrolled');
    if (message.includes('class not found')) return sendError(res, 404, message);
    return sendError(res, 400, message);
  }
});

app.delete('/api/enrollments/:id', authRequired, requireRole('student'), (req, res) => {
  const enrollmentId = Number(req.params.id);
  const student = getStudentByUser(req.user.id);
  if (!student) return sendError(res, 404, 'student profile not found');
  const enr = db.prepare('SELECT * FROM enrollments WHERE id=?').get(enrollmentId);
  if (!enr || enr.student_id !== student.id) return sendError(res, 404, 'enrollment not found');

  const grade = db.prepare('SELECT * FROM grades WHERE enrollment_id=?').get(enrollmentId);
  if (grade) return sendError(res, 400, 'cannot drop class after grading');

  db.prepare('DELETE FROM enrollments WHERE id=?').run(enrollmentId);
  logAudit(req.user.id, 'enrollment.delete', 'enrollment', enrollmentId, enr, null);
  res.json({ message: 'dropped' });
});

app.post('/api/grades', authRequired, requireRole('teacher'), (req, res) => {
  const { enrollment_id, score } = req.body || {};
  if (!enrollment_id || score === undefined) return sendError(res, 400, 'enrollment_id and score required');
  const gradeScore = Number(score);
  if (gradeScore < 0 || gradeScore > 100) return sendError(res, 400, 'score must be 0-100');

  const teacher = getTeacherByUser(req.user.id);
  if (!teacher) return sendError(res, 404, 'teacher profile not found');

  const enr = db
    .prepare(
      `SELECT e.*, cl.teacher_id FROM enrollments e
       JOIN classes cl ON cl.id=e.class_id
       WHERE e.id=?`,
    )
    .get(Number(enrollment_id));
  if (!enr) return sendError(res, 404, 'enrollment not found');
  if (enr.teacher_id !== teacher.id) return sendError(res, 403, 'Forbidden');

  const existing = db.prepare('SELECT * FROM grades WHERE enrollment_id=?').get(enr.id);
  let row;
  if (existing) {
    db.prepare('UPDATE grades SET score=?, updated_at=datetime(\'now\') WHERE enrollment_id=?').run(gradeScore, enr.id);
    row = db.prepare('SELECT * FROM grades WHERE enrollment_id=?').get(enr.id);
    logAudit(req.user.id, 'grade.update', 'grade', row.id, existing, row);
  } else {
    const info = db.prepare('INSERT INTO grades (enrollment_id, score) VALUES (?,?)').run(enr.id, gradeScore);
    row = db.prepare('SELECT * FROM grades WHERE id=?').get(info.lastInsertRowid);
    logAudit(req.user.id, 'grade.create', 'grade', row.id, null, row);
  }
  res.status(201).json(row);
});

app.get('/api/grades', authRequired, (req, res) => {
  if (req.user.role === 'student') {
    const student = getStudentByUser(req.user.id);
    if (!student) return sendError(res, 404, 'student profile not found');
    const rows = db
      .prepare(
        `SELECT g.id, g.score, g.updated_at, c.code as course_code, c.name as course_name,
                cl.semester, cl.schedule
         FROM grades g
         JOIN enrollments e ON e.id=g.enrollment_id
         JOIN classes cl ON cl.id=e.class_id
         JOIN courses c ON c.id=cl.course_id
         WHERE e.student_id=? ORDER BY g.id`,
      )
      .all(student.id);
    return res.json(rows);
  }
  if (req.user.role === 'teacher') {
    const teacher = getTeacherByUser(req.user.id);
    const rows = db
      .prepare(
        `SELECT g.id, g.score, g.updated_at, e.class_id, s.student_no, u.name as student_name
         FROM grades g
         JOIN enrollments e ON e.id=g.enrollment_id
         JOIN classes cl ON cl.id=e.class_id
         JOIN students s ON s.id=e.student_id
         JOIN users u ON u.id=s.user_id
         WHERE cl.teacher_id=? ORDER BY g.id`,
      )
      .all(teacher?.id || -1);
    return res.json(rows);
  }
  const rows = db.prepare('SELECT * FROM grades ORDER BY id').all();
  return res.json(rows);
});

app.get('/api/timetable', authRequired, requireRole('student'), (req, res) => {
  const student = getStudentByUser(req.user.id);
  if (!student) return sendError(res, 404, 'student profile not found');
  const { semester } = req.query;
  let query = `
    SELECT e.id as enrollment_id, cl.id as class_id, cl.semester, cl.schedule,
           c.code as course_code, c.name as course_name, c.credits,
           u.name as teacher_name
    FROM enrollments e
    JOIN classes cl ON cl.id=e.class_id
    JOIN courses c ON c.id=cl.course_id
    JOIN teachers t ON t.id=cl.teacher_id
    JOIN users u ON u.id=t.user_id
    WHERE e.student_id=?
  `;
  const params = [student.id];
  if (semester) {
    query += ' AND cl.semester=?';
    params.push(semester);
  }
  query += ' ORDER BY cl.schedule, c.code';
  const rows = db.prepare(query).all(...params);
  res.json(rows);
});

app.get('/api/audit-logs', authRequired, requireRole('admin'), (req, res) => {
  const limit = Math.min(Number(req.query.limit || 50), 200);
  const rows = db
    .prepare(
      `SELECT id, actor_user_id, action, target_type, target_id, before_json, after_json, created_at
       FROM audit_logs ORDER BY id DESC LIMIT ?`,
    )
    .all(limit);
  res.json(rows);
});

app.use('/previews', express.static(path.join(__dirname, 'docs/previews')));
app.use(express.static(path.join(__dirname, 'public')));

app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public/index.html'));
});

app.listen(PORT, () => {
  console.log(`Campus system listening on http://localhost:${PORT}`);
});
