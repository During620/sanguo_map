# 把当前代码打包并发布到 GitHub Pages（gh-pages 分支）
# 用法：在项目根目录执行
#   powershell -ExecutionPolicy Bypass -File scripts\deploy_pages.ps1
# 需要本机已经保存过 GitHub 凭据（推送过一次即可，Windows 会记住）
param(
    [string]$Repo = "https://github.com/during620/sanguo_map.git"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root

# credential.helper=manager 在本机指向的程序并未安装，改用 wincred 读 Windows 凭据管理器
$credHelper = @(
    "C:/Git/ucrt64/libexec/git-core/git-credential-wincred.exe",
    "C:/Program Files/Git/mingw64/libexec/git-core/git-credential-wincred.exe",
    "C:/Git/mingw64/libexec/git-core/git-credential-wincred.exe"
) | Where-Object { Test-Path $_ } | Select-Object -First 1

try {
    $dist = Join-Path $env:TEMP ("sanguo_deploy_" + [guid]::NewGuid().ToString("N"))
    Write-Host "1/4 合并志愿者提交并打包…"
    node scripts/merge_contributions.mjs
    node scripts/build_static_site.mjs --out $dist | Select-Object -Last 2

    Write-Host "2/4 生成发布提交…"
    Push-Location $dist
    git init -q
    git -c user.name="deploy" -c user.email="deploy@local" add -A
    git -c user.name="deploy" -c user.email="deploy@local" commit -q -m ("deploy " + (Get-Date -Format "yyyy-MM-dd HH:mm"))

    Write-Host "3/4 推送到 gh-pages…"
    $pushArgs = @("-c", "http.sslBackend=openssl")
    if ($credHelper) { $pushArgs += @("-c", ("credential.helper=" + $credHelper)) }
    $pushed = $false
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        git @pushArgs push --force $Repo HEAD:gh-pages
        if ($LASTEXITCODE -eq 0) { $pushed = $true; break }
        if ($attempt -lt 3) {
            Write-Host "推送失败（第 $attempt 次），15 秒后重试…" -ForegroundColor Yellow
            Start-Sleep -Seconds 15
        }
    }
    if (-not $pushed) { throw "推送 gh-pages 失败：GitHub 连接不稳定，稍后重跑一次即可。" }
    Pop-Location

    Write-Host "4/4 清理…"
    Remove-Item $dist -Recurse -Force -ErrorAction SilentlyContinue
    Write-Host "发布完成。GitHub Pages 大约 1 分钟后生效。"
}
finally {
    Pop-Location
}
