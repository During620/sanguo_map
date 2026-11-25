# 安装/修复：把三国地图本地服务做成“登录自启 + 每 10 分钟自愈 + 会话无关常驻”
# 关键点：任务动作用 wscript.exe 启动（GUI 进程，无控制台），
# 这样它拉起的 powershell 有自己的隐藏控制台，不会被任何终端关闭时的 CTRL_C 带走。
$ErrorActionPreference = "Continue"
$root = "C:\Users\BenDu\Documents\deepseek-harness\default-workspace\sanguo_map"
$log = Join-Path $root "outputs\logs\server-autostart.log"
$user = "$env:USERDOMAIN\$env:USERNAME"
$taskName = "SanguoMapLocalServer"
$launcher = "$root\scripts\run-server.vbs"

function L($m) {
    $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m
    Add-Content -LiteralPath $log -Value $line -Encoding UTF8
    Write-Host $line
}

L "=== 安装/修复常驻服务 ==="

$startBoundary = (Get-Date).AddMinutes(1).ToString("yyyy-MM-ddTHH:mm:ss")
$xmlPath = Join-Path $env:TEMP "sanguo_task.xml"
$xml = @"
<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo>
    <Description>三国演义时空地图本地服务 http://127.0.0.1:8765/</Description>
  </RegistrationInfo>
  <Triggers>
    <LogonTrigger>
      <Enabled>true</Enabled>
      <UserId>$user</UserId>
    </LogonTrigger>
    <TimeTrigger>
      <StartBoundary>$startBoundary</StartBoundary>
      <Enabled>true</Enabled>
      <Repetition>
        <Interval>PT10M</Interval>
        <StopAtDurationEnd>false</StopAtDurationEnd>
      </Repetition>
    </TimeTrigger>
  </Triggers>
  <Principals>
    <Principal id="Author">
      <UserId>$user</UserId>
      <LogonType>InteractiveToken</LogonType>
      <RunLevel>LeastPrivilege</RunLevel>
    </Principal>
  </Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings>
      <StopOnIdleEnd>false</StopOnIdleEnd>
      <RestartOnIdle>false</RestartOnIdle>
    </IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>7</Priority>
    <RestartOnFailure>
      <Interval>PT1M</Interval>
      <Count>3</Count>
    </RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec>
      <Command>wscript.exe</Command>
      <Arguments>"$launcher"</Arguments>
    </Exec>
  </Actions>
</Task>
"@
[IO.File]::WriteAllText($xmlPath, $xml, (New-Object System.Text.UnicodeEncoding($false, $true)))

$createOut = & schtasks.exe /create /tn $taskName /xml $xmlPath /f 2>&1
$taskOk = ($LASTEXITCODE -eq 0)
L ("计划任务注册: " + $(if ($taskOk) { "成功" } else { "失败 -> " + ($createOut -join " ") }))

# 启动文件夹兜底也改成走 wscript，避免控制台事件影响
$vbsPath = Join-Path ([Environment]::GetFolderPath('Startup')) "SanguoMapServer.vbs"
$vbs = @"
' start sanguo map server hidden at logon
Set sh = CreateObject("WScript.Shell")
sh.Run "wscript.exe ""$launcher""", 0, False
"@
Set-Content -LiteralPath $vbsPath -Value $vbs -Encoding ASCII
L "启动项兜底: $vbsPath"

# 立即运行任务（任务动作为 wscript，不受当前终端控制台影响）
if ($taskOk) {
    & schtasks.exe /run /tn $taskName 2>&1 | Out-Null
    L ("任务立即运行: " + $(if ($LASTEXITCODE -eq 0) { "成功" } else { "失败" }))
}

# 等端口就绪
$ok = $false
for ($i = 0; $i -lt 40; $i++) {
    Start-Sleep -Milliseconds 500
    try {
        $client = New-Object System.Net.Sockets.TcpClient
        $async = $client.BeginConnect("127.0.0.1", 8765, $null, $null)
        if ($async.AsyncWaitHandle.WaitOne(1000)) { $client.EndConnect($async); $client.Close(); $ok = $true; break }
        $client.Close()
    } catch { }
}
L ("端口自检: " + $(if ($ok) { "8765 已监听 OK" } else { "8765 未就绪 FAIL" }))
if (-not $ok) { exit 1 }
