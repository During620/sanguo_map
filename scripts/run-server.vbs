' Hidden launcher for the Sanguo map local server watchdog.
' Run by Task Scheduler / Startup folder. wscript.exe is a GUI process with no
' console, so the powershell it spawns gets its own hidden console and is not
' killed by CTRL_C/CTRL_CLOSE events from any terminal that started us.
Dim fso, sh, base, ps1
Set fso = CreateObject("Scripting.FileSystemObject")
base = fso.GetParentFolderName(WScript.ScriptFullName)
ps1 = base & "\run-server.ps1"
Set sh = CreateObject("WScript.Shell")
sh.Run "powershell.exe -NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File """ & ps1 & """", 0, False
