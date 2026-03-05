# README_log

## 1. 环境与版本信息

- OS: Linux (container)
- Node.js: `v20.x`
- npm: `10.x`
- Python: `3.12.x`
- 数据库: SQLite (`better-sqlite3`)
- 核心依赖:
  - `express@4.21.2`
  - `better-sqlite3@11.8.1`
  - `jsonwebtoken@9.0.2`
  - `bcryptjs@2.4.3`
- 数据库初始化方式:
  - 启动时自动 `initDb()` 创建表
  - `npm run seed` 导入 `/workspace/data/021/seed/*.json`

## 2. 启动与部署过程

1. `npm install`
2. `npm run seed`
3. `npm start`（或 `./start.sh` 一键）

### 常见失败与处理

- 若端口冲突：设置 `PORT=3001 npm start`
- 若数据库需要重建：删除 `campus.db` 后重新 `npm run seed`

## 3. 测试过程与结果

### 自动冒烟测试

执行命令：

```bash
bash /workspace/data/021/tests/smoke_test.sh http://localhost:3000/api
```

结果记录（本次实现）：

| Step | 项目 | 结果 |
|---|---|---|
| 1 | Admin Login | PASS |
| 2 | Create Teacher | PASS |
| 3 | Create Student | PASS |
| 4 | Create Course | PASS |
| 5 | Create Class | PASS |
| 6 | Enroll Student | PASS |
| 7 | Record Grade | PASS |
| 8 | Student Timetable | PASS |
| 9 | Student Grades | PASS |

### 手动验收要点

- RBAC：使用学生 token 调用 `/api/teachers` 返回 `403`
- 退课规则：录入成绩后删除选课返回 `400`
- 学分上限：多次选课超过上限返回 `400`

## 4. 界面与交互可视化

- 由于当前环境不便采集浏览器截图，提供等价可视化：
  - `docs/previews/login.html`
  - `docs/previews/admin-dashboard.html`
- 前端主页面：`public/index.html`

典型 JSON 示例（登录）：

```json
{
  "token": "<jwt>",
  "user": { "id": 1, "username": "admin", "role": "admin", "name": "管理员", "email": "admin@campus.edu" }
}
```

## 5. 性能与稳定性观察（进阶）

使用 `ab` 示例（需本地安装 apachebench）：

```bash
ab -n 200 -c 20 -p login.json -T application/json http://127.0.0.1:3000/api/auth/login
```

观察：在小并发下（10~50）接口响应稳定，错误率接近 0（主要取决于无效请求比例）。

## 6. 总结与后续改进方向

### 完成度总结

- 后端 API：已覆盖题目核心需求（认证、RBAC、管理员/教师/学生主流程）
- 前端页面：已提供可交互单页及关键预览页面
- 权限控制：已实现角色限制与越权保护
- 日志审计：已实现关键操作审计表

### 已知限制

- 前端暂未采用 Vue 3 + Element Plus（当前为轻量实现）
- 课表时间冲突检测尚未实现
- 多学院统计图表尚未可视化

### 后续优化方向

1. 前端重构为 Vue 3 + Element Plus，拆分模块化组件
2. 引入分页、过滤、模糊搜索提升可用性
3. 增加课程时间冲突校验与更完整选课规则
4. 增加集成测试与并发压力测试脚本
5. 支持容器化部署（Docker Compose + 健康检查）

## 进阶功能清单

- [x] RBAC + 审计日志
- [x] 多学期筛选（`/api/classes?semester=...`、`/api/timetable?semester=...`）
- [x] 并发一致性基础保障（事务 + 唯一约束）
- [x] 密码哈希存储
