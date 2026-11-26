# 部署指南 · Molex 年会初试

本文件说明如何把项目一键部署到云服务器。提供 **Linux 一键脚本** 和 **Windows 一键脚本** 两种方式。

---

## 方式一：Linux 服务器（推荐）

支持 Ubuntu / Debian / CentOS / RHEL / Rocky / AlmaLinux。脚本 `deploy.sh` 会自动完成：

1. 检测并安装 Docker + Docker Compose
2. 自动放行防火墙端口（ufw / firewalld）
3. 生成 `.env` 配置
4. 构建镜像并后台启动
5. 健康检查并打印访问地址与管理员密码

### 步骤

```bash
# 1. 上传项目到服务器（在你本地电脑执行）
scp -r staff-arcade root@<服务器IP>:/opt/

# 2. 登录服务器并进入项目目录
ssh root@<服务器IP>
cd /opt/staff-arcade

# 3. 执行一键部署（默认端口 3000）
sudo bash deploy.sh

# 可选：自定义端口 / 管理员密码
sudo PORT=8080 ADMIN_PASSWORD='YourStrongPass' bash deploy.sh
```

> ⚠️ 云服务器记得在 **安全组入站规则放行对应 TCP 端口**（如 3000）。脚本只能放行服务器系统防火墙，管不到云厂商安全组。

### 常用运维

```bash
cd /opt/staff-arcade
docker compose logs -f          # 查看日志
docker compose restart          # 重启
docker compose down             # 停止
docker compose up -d --build    # 更新代码后重新构建
```

---

## 方式二：Windows Server

需先安装 [Docker Desktop for Windows](https://www.docker.com/products/docker-desktop/)。在项目根目录以**管理员 PowerShell**运行：

```powershell
.\deploy.ps1                              # 默认端口 3000
.\deploy.ps1 -Port 8080 -AdminPassword "YourStrongPass"
```

---

## 配置项（.env）

脚本首次运行会生成 `.env`，可用以下变量调整：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `PORT` | `3000` | 对外端口 |
| `ADMIN_PASSWORD` | 自动生成 | 管理员密码（留空则自动生成并写入 data/） |
| `DAILY_LIMIT` | `3` | **每款游戏**每天次数 |
| `JUMP_DURATION_SECONDS` | `90` | 跳一跳时长 |
| `FLAPPY_DURATION_SECONDS` | `90` | 鲤跃龙门时长 |
| `GAME_TIMEZONE` | `Asia/Shanghai` | 每日零点重置时区 |

---

## 数据与备份

所有数据在 `data/` 目录：

- `data/db.json` —— 员工、成绩、签名密钥（**核心，务必备份**）
- `data/admin-password.txt` —— 管理员密码

```bash
# 备份
tar -czf backup-$(date +%F).tar.gz data/

# 恢复：停服务 → 解压回 data/ → 重启
docker compose down
tar -xzf backup-2026-11-24.tar.gz
docker compose up -d
```

> 只运行 **一个实例**。JSON 文件存储适合几百到几千人的内部活动，不要多进程共享同一个 `data` 目录。

---

## 常见问题

**Q：手机/外网访问不了？**
检查三处：① 云厂商安全组放行端口；② 服务器系统防火墙放行（脚本已处理）；③ 访问地址用服务器**公网 IP**。

**Q：端口被占用？**
`PORT=8080 bash deploy.sh` 换一个端口即可。

**Q：如何重置管理员密码？**
设置 `.env` 里的 `ADMIN_PASSWORD` 后 `docker compose up -d` 重启；或停机删除 `data/admin-password.txt` 后重启自动重新生成。

**Q：需要 HTTPS 吗？**
公网正式使用建议前置 Nginx/Caddy 反向代理并配置证书（Let's Encrypt）。内部局域网娱乐可直接用 `http://IP:端口`。
