# Molex 年会初试

一个可以直接部署到公司服务器、通过 `http://服务器IP:端口` 访问的年会热身小游戏。

玩家输入 **工号 + 姓名** 进入，挑战 **跳一跳** 和 **鲤跃龙门**（点击起飞、穿过柱子的 Flappy 玩法）。每款游戏每天 **3 次** 机会，成绩自动记录；管理员可在后台按游戏、日期、工号筛选并 **导出 CSV**。

项目零第三方运行依赖，只需要 Node.js；同时提供 Docker 部署方式。

---

## 界面预览

| 登录页 | 游戏大厅 |
| --- | --- |
| ![登录页](docs/preview-login.png) | ![游戏大厅](docs/preview-lobby.png) |

| 跳一跳 | 鲤跃龙门 |
| --- | --- |
| ![跳一跳](docs/preview-jump.png) | ![鲤跃龙门](docs/preview-flappy.png) |

![管理后台](docs/preview-admin.png)

> 截图使用演示数据，实际部署时排行榜和统计会随员工成绩自动更新。

---

## 两款游戏

| 游戏 | 操作 | 计分 | 单局时长 |
| --- | --- | --- | --- |
| **跳一跳** | 按住屏幕 / 空格蓄力，松手起跳 | 落到平台 +1，落到中心额外 +2 | 90 秒 |
| **鲤跃龙门** | 点击屏幕 / 空格让锦鲤向上飞 | 穿过一根龙门柱 +10 分 | 90 秒 |

- 两款游戏 **分别计算每日次数**，各有 3 次。
- 两款游戏 **分别排行榜**，分数不混在一起比较。
- 点击开始即消耗一次；中途刷新、退出或超时也会计入次数，只是不产生成绩。
- 跳一跳掉落、鲤跃龙门撞柱/撞顶/落地都会提前结束，按当前得分结算。

## 功能一览

- **年会主题 UI**：红金配色、灯笼、金色粒子、Molex 年会初试品牌
- **员工入场**：工号 + 姓名登记，首次登录自动建档
- **游戏大厅**：两款游戏卡片，显示今日最佳、剩余次数、单局时长
- **每日限额**：每款游戏每人每天 3 次（可配置），服务端强制校验
- **独立排行榜**：每款游戏都有今日榜 / 总榜
- **个人战绩**：剩余次数、今日最佳、最近成绩
- **管理后台**：`/admin`，密码登录，按游戏 / 日期 / 工号 / 姓名查询
- **CSV 导出**：UTF-8 带 BOM，Excel 直接打开，含游戏、得分、详情、当日排名
- **姓名修正**：首次登记姓名填错时，管理员可更正并同步历史记录
- **移动端适配**：手机浏览器可直接玩
- **数据持久化**：JSON 文件存储，首次启动自动生成管理员密码
- **旧版兼容**：旧数据（能量矩阵 / 2048 / 贪吃蛇）保留在后台，可继续导出

---

## 快速开始（本机试用）

要求：**Node.js 18.17 或更高版本**（推荐 20/22 LTS）。

```bash
cd staff-arcade
node server.js
```

不需要 `npm install`，因为项目没有第三方依赖。

启动后终端会打印本机、局域网地址和管理员密码。浏览器打开 `http://127.0.0.1:3000` 即可试玩。

> 首次启动会自动创建 `data/db.json` 和 `data/admin-password.txt`。请备份这两个文件。

---

## 部署到服务器（IP + 端口访问）

### 方式一：Docker Compose（推荐）

```bash
cd staff-arcade
docker compose up -d --build
cat data/admin-password.txt
```

同事访问 `http://服务器IP:3000`，管理后台为 `http://服务器IP:3000/admin`。

**必须放行 TCP 3000 端口**：

- 云服务器：安全组添加入站规则 TCP 3000。
- Ubuntu：`sudo ufw allow 3000/tcp`
- CentOS：
  ```bash
  sudo firewall-cmd --add-port=3000/tcp --permanent
  sudo firewall-cmd --reload
  ```
- Windows Server（管理员 PowerShell）：
  ```powershell
  New-NetFirewallRule -DisplayName "Molex Annual Game" -Direction Inbound -Protocol TCP -LocalPort 3000 -Action Allow
  ```

修改端口：编辑 `.env`（可从 `.env.example` 复制）中的 `PORT`，然后 `docker compose up -d`。

停止 / 更新：

```bash
docker compose down
docker compose up -d --build
```

### 方式二：直接运行 Node.js

```bash
cd /opt/staff-arcade
node server.js
```

建议用 `systemd` 或 `pm2` 守护进程。

#### systemd 示例

```ini
[Unit]
Description=Molex Annual Game
After=network.target

[Service]
Type=simple
User=arcade
WorkingDirectory=/opt/staff-arcade
ExecStart=/usr/bin/node /opt/staff-arcade/server.js
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=DAILY_LIMIT=3
Environment=JUMP_DURATION_SECONDS=90
Environment=FLAPPY_DURATION_SECONDS=90
Environment=GAME_TIMEZONE=Asia/Shanghai
# Environment=ADMIN_PASSWORD=换成你的密码
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now staff-arcade
journalctl -u staff-arcade -n 50 --no-pager
```

---

## 配置项

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 监听端口 |
| `HOST` | `0.0.0.0` | 监听地址；局域网访问必须保持 `0.0.0.0` |
| `DATA_DIR` | `./data` | 数据目录 |
| `ADMIN_PASSWORD` | 自动生成 | 管理员密码，设置后优先于文件 |
| `DAILY_LIMIT` | `3` | **每款游戏**每天次数（1–20） |
| `JUMP_DURATION_SECONDS` | `90` | 跳一跳时长（1–600 秒） |
| `FLAPPY_DURATION_SECONDS` | `90` | 鲤跃龙门时长（1–300 秒） |
| `GAME_TIMEZONE` | `Asia/Shanghai` | 每日零点重置时区 |

> `DAILY_LIMIT=3` 是每款游戏 3 次，两款合计最多 6 次。

---

## 管理后台与成绩导出

访问 `http://服务器IP:3000/admin`，可以：

1. 查看今日 / 指定日期的参与人数、挑战次数、平均分、最高分
2. 按游戏、日期、工号或姓名筛选
3. 查看每条成绩的详情（如「跳跃 18 · 完美 4」「穿柱 12 · 点击 45」）
4. 点击 **导出 CSV** 下载成绩
5. 在「员工姓名修正」中更正姓名并同步历史记录

CSV 列：

```text
工号, 姓名, 游戏, 日期, 当日第几次, 当日排名, 得分, 详情, 开始时间, 提交时间
```

CSV 使用 UTF-8 + BOM，Excel 双击打开不乱码。默认只导出已完成成绩；未完成局计入次数但不产生成绩行。

命令行导出：

```bash
TOKEN=$(curl -s -X POST http://127.0.0.1:3000/api/admin/login \
  -H 'Content-Type: application/json' \
  -d '{"password":"你的管理员密码"}' | jq -r .token)

curl -H "Authorization: Bearer $TOKEN" \
  "http://127.0.0.1:3000/api/admin/export.csv?date=all&game=jump" \
  -o scores-jump.csv
```

### 忘记管理员密码

- 设置了 `ADMIN_PASSWORD`：以环境变量为准，修改后重启。
- 未设置：查看 `data/admin-password.txt`；停机删除该文件并重启会重新生成。

---

## 数据与备份

```text
data/
├── db.json              # 员工、成绩、签名密钥
└── admin-password.txt   # 自动生成的管理员密码
```

```bash
tar -czf molex-game-backup-$(date +%F).tar.gz data/
```

恢复：停止服务，解压回 `data/`，再启动。

**只运行一个服务实例**：JSON 文件存储适用于几百到几千人的内部活动；不要多个进程同时挂载同一个 `DATA_DIR`。

从旧版升级：保留原 `data/` 启动新版，旧版游戏成绩会显示为「能量矩阵（旧版）」「2048（旧版）」「贪吃蛇（旧版）」，仍可查询和导出。

---

## 项目结构

```text
staff-arcade/
├── server.js                 # HTTP 服务、API、静态资源、鉴权、限额
├── lib/
│   ├── auth.js               # HMAC 令牌、密码校验
│   ├── store.js              # JSON 持久化（原子写入、Windows 重试）
│   └── util.js               # 日期、CSV、校验工具
├── public/
│   ├── index.html            # 登录 / 大厅 / 游戏 / 结算
│   ├── admin.html            # 管理后台
│   ├── css/style.css         # 红金年会主题
│   ├── css/admin.css
│   └── js/
│       ├── app.js            # 页面流程与接口
│       ├── sound.js          # WebAudio 音效
│       └── games/
│           ├── jump.js       # 跳一跳
│           └── flappy.js     # 鲤跃龙门
├── test/api.test.js
├── Dockerfile
├── docker-compose.yml
└── README.md
```

---

## 本地测试

```bash
npm test
```

覆盖：页面与游戏元数据、登录与姓名校验、每款游戏独立限额、并发开局、跳一跳/鲤跃龙门成绩校验、管理员按游戏筛选、CSV BOM 导出、姓名修正。

---

## 安全说明

- 玩家身份由「工号 + 姓名」自报，适合公司内部娱乐；强认证需接入 SSO / 企业微信 / 钉钉。
- 成绩由浏览器上报，服务端校验游戏规则一致性（跳一跳分数 = 跳跃 + 完美×2；鲤跃龙门分数 = 穿柱数×10），但无法完全防止高级作弊。
- 管理密码保存在服务器本地文件（权限 600）或环境变量中。
- 直接使用 `http://IP:端口` 不加密；公网使用请加 Nginx/Caddy HTTPS。
- 反向代理会让所有请求变成代理 IP，登录限流按代理 IP 计算。

---

## 常见问题

**Q：每天几次？**  
每款游戏每天 3 次，两款分别计数，合计最多 6 次。

**Q：刷新页面会退回次数吗？**  
不会。点击开始就扣除该游戏次数，未完成局也计入，但不会出现在导出成绩中。

**Q：跳一跳蓄力手感？**  
已针对低蓄力距离重新调参：轻点只跳一小段，按住越久跳得越远；蓄力时会显示预测落点。

**Q：手机能玩吗？**  
可以，页面和两款游戏都做了移动端适配；手机访问 `http://服务器局域网IP:3000` 即可。

**Q：导出 CSV 中文乱码？**  
已写入 UTF-8 BOM，正常双击不会乱码。

**Q：可以直接公网访问吗？**  
可以开放端口，但建议加 HTTPS 和更严格的身份认证。

---

## License

[MIT](./LICENSE)

页面与两款游戏均为原创实现，不包含第三方游戏素材。
