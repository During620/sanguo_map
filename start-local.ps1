# 三国演义历史时空分析系统 —— 本地启动脚本
# 用法：右键“使用 PowerShell 运行”，或在终端执行 .\start-local.ps1
param(
    [string]$HostAddress = "127.0.0.1",
    [int]$Port = 8765
)

$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot

$python = (Get-Command python -ErrorAction SilentlyContinue).Source
if (-not $python) {
    $python = (Get-Command py -ErrorAction SilentlyContinue).Source
}
if (-not $python) {
    throw "未找到 Python，请先安装 Python 3.11 或更高版本。"
}

Write-Host "使用 Python: $python"
Write-Host "服务地址: http://${HostAddress}:$Port/"
Write-Host "按 Ctrl+C 停止服务。"
& $python scripts\serve.py --host $HostAddress --port $Port
