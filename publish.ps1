# 一键发布：把源码推到 GitHub(main)，再把打包结果发布到 gh-pages
# 用法：双击同目录下的「发布.cmd」，或执行 powershell -ExecutionPolicy Bypass -File publish.ps1
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $root

# 这台机器上 credential.helper=manager 指向的程序其实没装，git 会直接报「读不到用户名」。
# 这里改成能找到的 wincred（凭据存在 Windows 凭据管理器里，就是 git:https://github.com 那条）。
$helpers = @(
    "C:/Git/ucrt64/libexec/git-core/git-credential-wincred.exe",
    "C:/Program Files/Git/mingw64/libexec/git-core/git-credential-wincred.exe",
    "C:/Git/mingw64/libexec/git-core/git-credential-wincred.exe"
) | Where-Object { Test-Path $_ }
$credArg = if ($helpers) { @("-c", ("credential.helper=" + $helpers[0])) } else { @() }

function Write-Step($text) { Write-Host ""; Write-Host "== $text ==" -ForegroundColor Cyan }
function Pause-Exit($code) {
    Write-Host ""
    if ($code -eq 0) { Write-Host "发布完成。" -ForegroundColor Green }
    else { Write-Host "出错了，请看上面的提示。" -ForegroundColor Red }
    Read-Host "按回车关闭窗口"
    exit $code
}

try {
    Write-Step "1/4 检查改动"
    $status = git status --porcelain
    if ($status) {
        Write-Host "有未提交的改动：" -ForegroundColor Yellow
        Write-Host $status
        Write-Host "这些改动不会被发布（需要先提交）。继续？Ctrl+C 可取消。" -ForegroundColor Yellow
        Start-Sleep -Seconds 5
    } else {
        Write-Host "工作区干净。"
    }

    Write-Step "2/4 推送到 GitHub（main）"
    $pushed = $false
    for ($attempt = 1; $attempt -le 3; $attempt++) {
        git @credArg -c http.sslBackend=openssl push origin master:main
        if ($LASTEXITCODE -eq 0) { $pushed = $true; break }
        if ($attempt -lt 3) {
            Write-Host "推送失败（第 $attempt 次），15 秒后重试…" -ForegroundColor Yellow
            Start-Sleep -Seconds 15
        }
    }
    if (-not $pushed) { Pause-Exit 1 }

    Write-Step "3/4 打包并发布到 gh-pages"
    & powershell -ExecutionPolicy Bypass -File (Join-Path $root "scripts\deploy_pages.ps1")
    if ($LASTEXITCODE -ne 0) { Pause-Exit 1 }

    Write-Host ""
    Write-Step "4/4 同步到自己的服务器（sanguo.1415926.love）"
    Write-Host "会提示输入服务器密码（ssh sanguo@121.41.19.2）。" -ForegroundColor Yellow
    & powershell -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root "scripts\deploy_server.ps1")
    if ($LASTEXITCODE -ne 0) { Write-Host "服务器同步失败，GitHub Pages 已是最新。" -ForegroundColor Yellow }

    Write-Host ""
    Write-Host "线上地址：https://sanguo.1415926.love/" -ForegroundColor Green
    Write-Host "备用地址：https://during620.github.io/sanguo_map/" -ForegroundColor Green
    Write-Host "大约 1 分钟后生效，刷新时记得 Ctrl+F5。"
    Pause-Exit 0
}
catch {
    Write-Host ""
    Write-Host "执行失败：$($_.Exception.Message)" -ForegroundColor Red
    Pause-Exit 1
}
