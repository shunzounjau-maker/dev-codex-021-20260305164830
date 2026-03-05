# Problem 021 — 校园管理系统 (Campus Management System)

本仓库提供一个可本地运行的校园管理系统实现，覆盖管理员、教师、学生三类角色的核心流程，包括认证、权限、课程与开课管理、选课、成绩录入与查询。

## 技术栈

- 后端：Node.js 20 + Express 4
- 数据库：SQLite（`better-sqlite3`）
- 认证：JWT（`jsonwebtoken`）
- 密码：`bcryptjs` 哈希存储
- 前端：轻量 SPA（原生 HTML/CSS/JS，提供功能入口）

## 项目结构

```text
.
├── db.js                     # SQLite schema/init
├── server.js                 # REST API + RBAC + 业务逻辑
├── scripts/seed.js           # 导入 /workspace/data/021/seed/*
├── public/index.html         # 前端单页
├── docs/previews/*.html      # 关键页面静态预览
├── start.sh                  # 一键启动
└── README_log.md             # 过程记录与测试总结
```

## 快速启动

```bash
./start.sh
```

默认监听：`http://localhost:3000`

### 手动分步启动

```bash
npm install
npm run seed
npm start
```

## 预置数据

- seed 目录：`/workspace/data/021/seed`
- 导入命令：

```bash
npm run seed
```

> 首次 `./start.sh` 会自动安装依赖并导入 seed。

## 默认账号（来自 seed）

- 管理员：`admin / admin123`
- 教师、学生账号见 `/workspace/data/021/seed/users.json`

## API 概览

统一前缀：`/api`

### 认证与个人信息

- `POST /auth/login` 登录
- `GET /profile` 查看个人信息
- `PUT /profile` 修改个人信息

### 管理员

- `GET/POST/PUT/DELETE /teachers`
- `GET/POST/PUT/DELETE /students`
- `GET/POST/PUT/DELETE /courses`
- `GET/POST/PUT /classes`
- `GET /dashboard`
- `GET /audit-logs`

### 教师

- `GET /teacher/classes` 查看所授开课
- `GET /teacher/classes/:classId/students` 查看班级学生
- `POST /grades` 录入/修改成绩

### 学生

- `POST /enrollments` 选课
- `DELETE /enrollments/:id` 退课（成绩录入后不可退）
- `GET /timetable` 查看课表
- `GET /grades` 查看成绩

## 关键业务规则

- RBAC：越权访问返回 `403`
- 学分上限：默认每学期 30 学分（环境变量 `CREDIT_LIMIT` 可调）
- 选课并发安全：
  - 事务包裹选课写入
  - 唯一约束 `UNIQUE(class_id, student_id)` 防重复选课
- 容量限制：选课前检查班级已选人数与 `capacity`
- 密码仅哈希存储，不落明文
- 审计日志：关键变更写入 `audit_logs`

## 冒烟测试

启动服务后执行：

```bash
bash /workspace/data/021/tests/smoke_test.sh http://localhost:3000/api
```

或：

```bash
npm run test:smoke
```

## 前端与预览

- 在线界面：`http://localhost:3000`
- 静态预览：
  - `/previews/login.html`
  - `/previews/admin-dashboard.html`

## 说明

- 本实现优先满足题目核心验收点与自动冒烟流程。
- 如需 Vue 3 + Element Plus 完整前端重构，可在当前 API 基础上平滑替换。
