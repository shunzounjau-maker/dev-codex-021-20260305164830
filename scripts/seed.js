import fs from 'fs';
import path from 'path';
import bcrypt from 'bcryptjs';
import db, { initDb } from '../db.js';

const seedRoot = process.env.SEED_DIR || '/workspace/data/021/seed';

function loadJson(name) {
  const file = path.join(seedRoot, name);
  if (!fs.existsSync(file)) return [];
  return JSON.parse(fs.readFileSync(file, 'utf-8'));
}

function upsertUser(user) {
  const hash = bcrypt.hashSync(user.password, 10);
  const existing = db.prepare('SELECT id FROM users WHERE username=?').get(user.username);
  if (existing) {
    db.prepare(`UPDATE users SET password_hash=?, role=?, name=?, email=? WHERE id=?`).run(
      hash,
      user.role,
      user.name,
      user.email || null,
      existing.id,
    );
    return existing.id;
  }
  const info = db.prepare(
    `INSERT INTO users (username, password_hash, role, name, email) VALUES (?, ?, ?, ?, ?)`,
  ).run(user.username, hash, user.role, user.name, user.email || null);
  return info.lastInsertRowid;
}

function seed() {
  initDb();
  const users = loadJson('users.json');
  const teachers = loadJson('teachers.json');
  const students = loadJson('students.json');
  const courses = loadJson('courses.json');
  const classes = loadJson('classes.json');

  const tx = db.transaction(() => {
    for (const user of users) {
      upsertUser(user);
    }

    for (const teacher of teachers) {
      const user = db.prepare('SELECT id FROM users WHERE username=?').get(teacher.username);
      if (!user) continue;
      const existing = db.prepare('SELECT id FROM teachers WHERE staff_no=?').get(teacher.staff_no);
      if (existing) {
        db.prepare('UPDATE teachers SET user_id=?, department=? WHERE id=?').run(
          user.id,
          teacher.department || null,
          existing.id,
        );
      } else {
        db.prepare('INSERT INTO teachers (user_id, staff_no, department) VALUES (?, ?, ?)').run(
          user.id,
          teacher.staff_no,
          teacher.department || null,
        );
      }
    }

    for (const student of students) {
      const user = db.prepare('SELECT id FROM users WHERE username=?').get(student.username);
      if (!user) continue;
      const existing = db.prepare('SELECT id FROM students WHERE student_no=?').get(student.student_no);
      if (existing) {
        db.prepare('UPDATE students SET user_id=?, grade=?, class_name=? WHERE id=?').run(
          user.id,
          student.grade || null,
          student.class_name || null,
          existing.id,
        );
      } else {
        db.prepare('INSERT INTO students (user_id, student_no, grade, class_name) VALUES (?, ?, ?, ?)').run(
          user.id,
          student.student_no,
          student.grade || null,
          student.class_name || null,
        );
      }
    }

    for (const course of courses) {
      const existing = db.prepare('SELECT id FROM courses WHERE code=?').get(course.code);
      if (existing) {
        db.prepare('UPDATE courses SET name=?, credits=?, description=? WHERE id=?').run(
          course.name,
          course.credits,
          course.description || null,
          existing.id,
        );
      } else {
        db.prepare('INSERT INTO courses (code, name, credits, description) VALUES (?, ?, ?, ?)').run(
          course.code,
          course.name,
          course.credits,
          course.description || null,
        );
      }
    }

    for (const item of classes) {
      const course = db.prepare('SELECT id FROM courses WHERE code=?').get(item.course_code);
      const teacher = db.prepare('SELECT id FROM teachers WHERE staff_no=?').get(item.teacher_staff_no);
      if (!course || !teacher) continue;

      const existing = db
        .prepare('SELECT id FROM classes WHERE course_id=? AND teacher_id=? AND semester=? AND schedule=?')
        .get(course.id, teacher.id, item.semester, item.schedule || null);
      if (!existing) {
        db.prepare(
          'INSERT INTO classes (course_id, teacher_id, semester, schedule, capacity) VALUES (?, ?, ?, ?, ?)',
        ).run(course.id, teacher.id, item.semester, item.schedule || null, item.capacity || 30);
      }
    }
  });

  tx();
  console.log('Seed data imported');
}

seed();
