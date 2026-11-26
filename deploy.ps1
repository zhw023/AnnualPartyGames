# ============================================================================
# Molex 年会初试 · 一键部署脚本（Windows Server / Windows 10/11，需管理员 PowerShell）
#
# 用法（在项目根目录，以管理员身份运行 PowerShell）：
#   .\deploy.ps1                       # 使用默认端口 3000
#   .\deploy.ps1 -Port 8080           # 自定义端口
#   .\deploy.ps1 -AdminPassword "MyPass"  # 指定管理员密码
#
# 前置：需已安装 Docker Desktop（或 Docker Engine for Windows）。
# ============================================================================
param(
  [int]$Port = 3000,
  [string]$AdminPassword = "",
  [int]$DailyLimit = 3,
  [int]$JumpDuration = 90,
  [int]$FlappyDuration = 90,
  [string]$GameTimezone = "Asia/Shanghai"
)

$ErrorActionPreference = "Stop"
function Info($m){ Write-Host "[INFO] $m" -ForegroundColor Cyan }
function Ok($m){ Write-Host "[ OK ] $m" -ForegroundColor Green }
function Warn($m){ Write-Host "[WARN] $m" -ForegroundColor Yellow }
function Fail($m){ Write-Host "[FAIL] $m" -ForegroundColor Red }

# ---------- 0. 前置检查 ----------
if (-not (Test-Path "server.js") -or -not (Test-Path "docker-compose.yml")) {
  Fail "当前目录缺少 server.js / docker-compose.yml，请在项目根目录执行本脚本。"
  exit 1
}
$ProjectDir = (Get-Location).Path
Info "项目目录：$ProjectDir"

# 检查管理员权限
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) { Warn "当前不是管理员 PowerShell，防火墙规则可能无法添加。建议以管理员身份重开。" }

# ---------- 1. 检查 Docker ----------
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) {
  Fail "未检测到 Docker。请先安装 Docker Desktop for Windows：https://www.docker.com/products/docker-desktop/"
  exit 1
}
Ok "已检测到 Docker：$((docker --version) -join ' ')"

# 确认 Docker 引擎已运行
$engineOk = $false
for ($i=0; $i -lt 20; $i++) {
  try { docker info *> $null; $engineOk = $true; break } catch { Start-Sleep -Seconds 2 }
}
if (-not $engineOk) { Fail "Docker 引擎未运行，请先启动 Docker Desktop 并等待其就绪。"; exit 1 }
Ok "Docker 引擎运行中"

# compose 命令
$dc = "docker compose"
try { docker compose version *> $null } catch { $dc = "docker-compose" }
Ok "使用：$dc"

# ---------- 2. 放行防火墙端口 ----------
Info "添加 Windows 防火墙入站规则（TCP $Port）..."
try {
  $ruleName = "Molex Annual Game $Port"
  $existing = Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue
  if (-not $existing) {
    New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow | Out-Null
    Ok "已添加防火墙规则：$ruleName"
  } else {
    Ok "防火墙规则已存在：$ruleName"
  }
} catch { Warn "添加防火墙规则失败（非管理员？）：$($_.Exception.Message)" }
Warn "若使用云服务器，请同时在【安全组】入站规则放行 TCP $Port。"

# ---------- 3. 生成 .env ----------
if (-not (Test-Path ".env")) {
  Info "生成 .env 配置文件..."
  $envContent = @"
PORT=$Port
ADMIN_PASSWORD=$AdminPassword
DAILY_LIMIT=$DailyLimit
JUMP_DURATION_SECONDS=$JumpDuration
FLAPPY_DURATION_SECONDS=$FlappyDuration
GAME_TIMEZONE=$GameTimezone
"@
  Set-Content -Path ".env" -Value $envContent -Encoding UTF8
  Ok ".env 已生成"
} else {
  Ok "已存在 .env，保留现有配置"
}

# ---------- 4. 构建并启动 ----------
Info "开始构建镜像并启动服务（首次构建可能需要 1-2 分钟）..."
if ($dc -eq "docker compose") { docker compose up -d --build } else { docker-compose up -d --build }
if ($LASTEXITCODE -ne 0) { Fail "docker compose 启动失败，请检查日志。"; exit 1 }

# ---------- 5. 健康检查 ----------
Info "等待服务就绪..."
$healthOk = $false
for ($i=0; $i -lt 30; $i++) {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$Port/api/health" -UseBasicParsing -TimeoutSec 3
    if ($r.StatusCode -eq 200) { $healthOk = $true; break }
  } catch { }
  Start-Sleep -Seconds 1
}

# ---------- 6. 输出结果 ----------
$ips = Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } | Select-Object -ExpandProperty IPAddress -Unique
Write-Host ""
Write-Host "============================================================"
if ($healthOk) { Ok "部署成功！服务已启动。" } else { Warn "服务已启动但健康检查未通过，请用 '$dc logs -f' 查看日志。" }
Write-Host "------------------------------------------------------------"
Write-Host "  本机访问   http://127.0.0.1:$Port"
foreach ($ip in $ips) { Write-Host "  内网访问   http://${ip}:$Port" }
Write-Host "  公网访问   http://<服务器公网IP>:$Port   （需云安全组放行 $Port）"
Write-Host "  管理后台   http://<服务器IP>:$Port/admin"
Write-Host "------------------------------------------------------------"
if (Test-Path "data/admin-password.txt") {
  Write-Host "  管理员密码 $((Get-Content data/admin-password.txt -Raw).Trim())"
  Write-Host "  （已保存到 data/admin-password.txt）"
} else {
  Write-Host "  管理员密码 见 data/admin-password.txt 或 .env 中的 ADMIN_PASSWORD"
}
Write-Host "============================================================"
Write-Host ""
Write-Host "常用运维命令："
Write-Host "  查看日志   $dc logs -f"
Write-Host "  停止服务   $dc down"
Write-Host "  重启服务   $dc restart"
Write-Host "  更新代码   $dc up -d --build"
Write-Host ""
