# 自动发布（无交互）：源码推送到 GitHub(main)，再打包发布到 gh-pages
# 由计划任务 SanguoMapPublish 以「当前登录用户」身份运行，
# 这样能用上 Windows 凭据管理器里已保存的 GitHub 凭据（沙箱里的进程用不了）。
# 日志：outputs\publish.log
$ErrorActionPreference = "Continue"
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$logDir = Join-Path $root "outputs"
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }
$log = Join-Path $logDir "publish.log"
$nodeDir = Join-Path $env:USERPROFILE "AppData\Local\Programs\nodejs"
if (Test-Path $nodeDir) { $env:Path = $nodeDir + ";" + $env:Path }

function Log($msg) {
    $line = "[{0}] {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $msg
    Add-Content -Path $log -Value $line -Encoding utf8
    Write-Host $line
}

$exit = 0
try {
    Log "=== 开始发布 ==="
    Log ("本地 HEAD: " + (git rev-parse --short HEAD))

    Log "--- 1/2 推送源码到 main ---"
    $out = git -c http.sslBackend=openssl push origin master:main 2>&1 | ForEach-Object { "$_" }
    $code = $LASTEXITCODE
    $out | ForEach-Object { if ($_.Trim()) { Log $_ } }
    if ($code -ne 0) { throw "推送 main 失败（退出码 $code），多半是 GitHub 凭据过期" }

    Log "--- 2/2 打包并推送 gh-pages ---"
    $out2 = & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "scripts\deploy_pages.ps1") 2>&1 | ForEach-Object { "$_" }
    $code2 = $LASTEXITCODE
    $out2 | ForEach-Object { if ($_.Trim()) { Log $_ } }
    if ($code2 -ne 0) { throw "发布 gh-pages 失败（退出码 $code2）" }

    Log ("远端 main:     " + (git ls-remote origin refs/heads/main))
    Log ("远端 gh-pages: " + (git ls-remote origin refs/heads/gh-pages))
    Log "=== 发布成功 ==="
}
catch {
    Log ("!!! 失败: " + $_.Exception.Message)
    $exit = 1
}
exit $exit
