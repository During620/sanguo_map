# 把站点发布到自己的服务器（sanguo.1415926.love）
# 用法：powershell -ExecutionPolicy Bypass -File scripts\deploy_server.ps1
# 首次运行会提示输入服务器密码（ssh sanguo@121.41.19.2），之后每次也一样；
# 不想输密码的话，可以在服务器上把自己的公钥加进 ~/.ssh/authorized_keys。
param(
    [string]$Target = "sanguo@121.41.19.2",
    [string]$SiteRoot = "/home/sanguo/sanguo-site",
    [string]$ServeRoot = "/home/sanguo/sanguo-serve"
)

$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Push-Location $root

try {
    $dist = Join-Path $env:TEMP ("sanguo_server_" + [guid]::NewGuid().ToString("N"))
    Write-Host "1/3 打包静态站点…"
    node scripts/build_static_site.mjs --out $dist | Select-Object -Last 1

    $tar = Join-Path $env:TEMP "sanguo-server.tar.gz"
    if (Test-Path $tar) { Remove-Item $tar -Force }
    tar -czf $tar -C $dist .
    Remove-Item $dist -Recurse -Force -ErrorAction SilentlyContinue

    # known_hosts 放在仓库内的 .deploy/（已被 .gitignore 排除），这样主机指纹能记住
    $known = Join-Path $root ".deploy\known_hosts"
    New-Item -ItemType Directory -Force -Path (Split-Path $known) | Out-Null
    $sshOpts = @("-o", "StrictHostKeyChecking=accept-new", "-o", "UserKnownHostsFile=$known", "-o", "ConnectTimeout=15")

    Write-Host "2/3 上传到服务器…"
    & scp @sshOpts $tar "${Target}:/home/sanguo/sanguo-upload.tar.gz"
    if ($LASTEXITCODE -ne 0) { throw "上传失败（scp 退出码 $LASTEXITCODE）" }
    & scp @sshOpts (Join-Path $root "scripts\deploy_remote.sh") "${Target}:/home/sanguo/deploy_remote.sh"
    if ($LASTEXITCODE -ne 0) { throw "上传部署脚本失败（scp 退出码 $LASTEXITCODE）" }

    Write-Host "3/3 解包、切换、重启…"
    & ssh @sshOpts $Target "bash /home/sanguo/deploy_remote.sh"
    if ($LASTEXITCODE -ne 0) { throw "远端部署失败（ssh 退出码 $LASTEXITCODE）" }
    Write-Host "已发布：https://sanguo.1415926.love/" -ForegroundColor Green
}
finally {
    Pop-Location
}
