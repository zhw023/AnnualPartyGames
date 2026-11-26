#!/usr/bin/env bash
# ============================================================================
# Molex 年会初试 · 一键部署脚本（Linux：Ubuntu / Debian / CentOS / RHEL / Rocky / Alma）
#
# 用法（在项目根目录执行，需 root 或 sudo）：
#   sudo bash deploy.sh                 # 使用默认端口 3000
#   sudo PORT=8080 bash deploy.sh       # 自定义端口
#   sudo ADMIN_PASSWORD=MyPass bash deploy.sh   # 指定管理员密码
#
# 脚本会：
#   1. 检测并安装 Docker + Docker Compose 插件
#   2. 放行防火墙端口（ufw / firewalld 自动识别）
#   3. 用 docker compose 构建并后台启动服务
#   4. 打印访问地址、管理员密码、常用运维命令
# ============================================================================
set -euo pipefail

# ---------- 可调参数（可用环境变量覆盖） ----------
PORT="${PORT:-3000}"
DAILY_LIMIT="${DAILY_LIMIT:-3}"
JUMP_DURATION_SECONDS="${JUMP_DURATION_SECONDS:-90}"
FLAPPY_DURATION_SECONDS="${FLAPPY_DURATION_SECONDS:-90}"
GAME_TIMEZONE="${GAME_TIMEZONE:-Asia/Shanghai}"
ADMIN_PASSWORD="${ADMIN_PASSWORD:-}"

# ---------- 颜色输出 ----------
RED='\033[0;31m'; GREEN='\033[0;32m'; YELLOW='\033[1;33m'; BLUE='\033[0;34m'; NC='\033[0m'
info()  { echo -e "${BLUE}[INFO]${NC} $*"; }
ok()    { echo -e "${GREEN}[ OK ]${NC} $*"; }
warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
err()   { echo -e "${RED}[FAIL]${NC} $*"; }

# ---------- 0. 前置检查 ----------
if [ "$(id -u)" -ne 0 ]; then
  err "请使用 root 或 sudo 运行本脚本： sudo bash deploy.sh"
  exit 1
fi

if [ ! -f "server.js" ] || [ ! -f "docker-compose.yml" ]; then
  err "当前目录缺少 server.js / docker-compose.yml，请在项目根目录执行本脚本。"
  exit 1
fi

PROJECT_DIR="$(pwd)"
info "项目目录：$PROJECT_DIR"

# ---------- 1. 安装 Docker ----------
if command -v docker >/dev/null 2>&1; then
  ok "已检测到 Docker：$(docker --version)"
else
  info "未检测到 Docker，开始安装..."
  if [ -f /etc/os-release ]; then . /etc/os-release; else err "无法识别系统版本"; exit 1; fi
  case "${ID:-}${ID_LIKE:-}" in
    *ubuntu*|*debian*)
      apt-get update -y
      apt-get install -y ca-certificates curl gnupg
      curl -fsSL https://get.docker.com | sh
      ;;
    *centos*|*rhel*|*rocky*|*almalinux*|*fedora*)
      if command -v dnf >/dev/null 2>&1; then
        dnf install -y yum-utils || true
      else
        yum install -y yum-utils || true
      fi
      curl -fsSL https://get.docker.com | sh
      ;;
    *)
      warn "未识别的发行版 ${ID:-unknown}，尝试通用安装脚本..."
      curl -fsSL https://get.docker.com | sh
      ;;
  esac
  systemctl enable --now docker || true
  ok "Docker 安装完成：$(docker --version)"
fi

# 确保 compose 可用（v2 插件或独立 compose）
if docker compose version >/dev/null 2>&1; then
  DC="docker compose"
  ok "使用 Docker Compose 插件"
elif command -v docker-compose >/dev/null 2>&1; then
  DC="docker-compose"
  ok "使用独立 docker-compose"
else
  info "未检测到 Compose，安装 compose 插件..."
  if command -v apt-get >/dev/null 2>&1; then
    apt-get install -y docker-compose-plugin || true
  elif command -v dnf >/dev/null 2>&1; then
    dnf install -y docker-compose-plugin || true
  elif command -v yum >/dev/null 2>&1; then
    yum install -y docker-compose-plugin || true
  fi
  if docker compose version >/dev/null 2>&1; then DC="docker compose"; else DC="docker-compose"; fi
fi

# ---------- 2. 放行防火墙端口 ----------
info "检查防火墙并放行 TCP $PORT ..."
if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
  ufw allow "$PORT/tcp" || true
  ok "ufw 已放行 $PORT/tcp"
elif command -v firewall-cmd >/dev/null 2>&1 && firewall-cmd --state >/dev/null 2>&1; then
  firewall-cmd --permanent --add-port="$PORT/tcp" || true
  firewall-cmd --reload || true
  ok "firewalld 已放行 $PORT/tcp"
else
  warn "未检测到活跃的 ufw/firewalld，若使用云厂商安全组请手动放行 TCP $PORT"
fi

# ---------- 3. 生成 .env（不存在时） ----------
if [ ! -f ".env" ]; then
  info "生成 .env 配置文件..."
  cat > .env <<EOF
PORT=$PORT
ADMIN_PASSWORD=$ADMIN_PASSWORD
DAILY_LIMIT=$DAILY_LIMIT
JUMP_DURATION_SECONDS=$JUMP_DURATION_SECONDS
FLAPPY_DURATION_SECONDS=$FLAPPY_DURATION_SECONDS
GAME_TIMEZONE=$GAME_TIMEZONE
EOF
  ok ".env 已生成"
else
  ok "已存在 .env，保留现有配置"
fi

# ---------- 4. 构建并启动 ----------
info "开始构建镜像并启动服务（首次构建可能需要 1-2 分钟）..."
$DC up -d --build

# ---------- 5. 健康检查 ----------
info "等待服务就绪..."
HEALTH_OK=0
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:${PORT}/api/health" >/dev/null 2>&1; then
    HEALTH_OK=1; break
  fi
  sleep 1
done

# ---------- 6. 输出结果 ----------
IP_LIST=$(hostname -I 2>/dev/null | tr ' ' '\n' | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$' || true)
PUBLIC_HINT="$(curl -fsS --max-time 3 https://api.ipify.org 2>/dev/null || true)"

echo ""
echo "============================================================"
if [ "$HEALTH_OK" -eq 1 ]; then
  ok "部署成功！服务已启动。"
else
  warn "服务已启动但健康检查未通过，请用 '$DC logs -f' 查看日志排查。"
fi
echo "------------------------------------------------------------"
echo "  本机访问   http://127.0.0.1:${PORT}"
for ip in $IP_LIST; do
  echo "  内网访问   http://${ip}:${PORT}"
done
if [ -n "$PUBLIC_HINT" ]; then
  echo "  公网访问   http://${PUBLIC_HINT}:${PORT}   （需云安全组放行 ${PORT}）"
else
  echo "  公网访问   http://<服务器公网IP>:${PORT}   （需云安全组放行 ${PORT}）"
fi
echo "  管理后台   http://<服务器IP>:${PORT}/admin"
echo "------------------------------------------------------------"
if [ -f "data/admin-password.txt" ]; then
  echo "  管理员密码 $(cat data/admin-password.txt)"
  echo "  （已保存到 data/admin-password.txt）"
else
  echo "  管理员密码 见 data/admin-password.txt 或 .env 中的 ADMIN_PASSWORD"
fi
echo "============================================================"
echo ""
echo "常用运维命令："
echo "  查看日志   $DC logs -f"
echo "  停止服务   $DC down"
echo "  重启服务   $DC restart"
echo "  更新代码   $DC up -d --build"
echo "  备份数据   tar -czf backup-\$(date +%F).tar.gz data/"
echo ""
echo "⚠ 提醒：若手机/外网访问不了，请在云服务器【安全组】入站规则放行 TCP ${PORT}。"
echo ""
