# 三国地图本地服务看护脚本：服务退出或崩溃后自动重启
# 由启动项以隐藏窗口方式调用，不需要手工运行。
$ErrorActionPreference = "SilentlyContinue"
$root = Split-Path -Parent $PSScriptRoot
$python = "C:\Users\BenDu\AppData\Local\Programs\Python\Python315\python.exe"
$hostAddr = "127.0.0.1"
$port = 8765
$logDir = Join-Path $root "outputs\logs"
$logFile = Join-Path $logDir "server.log"

New-Item -ItemType Directory -Force -Path $logDir | Out-Null
if ((Test-Path $logFile) -and ((Get-Item $logFile).Length -gt 5MB)) {
    Move-Item -LiteralPath $logFile -Destination "$logFile.1" -Force
}

# 单实例锁：计划任务和启动文件夹同时拉起时，只保留一个看护进程
$mutex = New-Object System.Threading.Mutex($false, "Global\SanguoMapServerWatchdog")
if (-not $mutex.WaitOne(0)) { exit 0 }

function Test-Port {
    param([string]$Target, [int]$Port)
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $async = $client.BeginConnect($Target, $Port, $null, $null)
        if (-not $async.AsyncWaitHandle.WaitOne(1000)) { $client.Close(); return $false }
        $client.EndConnect($async)
        $client.Close()
        return $true
    } catch { return $false }
}

# 关键：serve.py 的输出必须重定向到真实文件句柄。
# 通过 WMI / 启动项拉起时没有控制台，标准输出句柄无效会让 print 抛异常导致服务秒退。
while ($true) {
    if (-not (Test-Port -Target $hostAddr -Port $port)) {
        $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
        Add-Content -LiteralPath $logFile -Value "[$stamp] starting server on ${hostAddr}:${port}" -Encoding UTF8
        & $python "$root\scripts\serve.py" --host $hostAddr --port $port 2>&1 | Out-File -LiteralPath $logFile -Append -Encoding utf8
        Start-Sleep -Seconds 5
    } else {
        Start-Sleep -Seconds 10
    }
}
