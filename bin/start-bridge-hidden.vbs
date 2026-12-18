' Launches the local DSH-Xshell Bridge Daemon silently in the background (no CMD flash).
Option Explicit

Dim fso, shell, scriptDir, rootDir, nodeExe, daemonJs, localAppData, userProfile
Set fso = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")

scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
rootDir = fso.GetParentFolderName(scriptDir)
daemonJs = fso.BuildPath(rootDir, "src\bridge-daemon.cjs")

localAppData = shell.ExpandEnvironmentStrings("%LOCALAPPDATA%")
userProfile = shell.ExpandEnvironmentStrings("%USERPROFILE%")

nodeExe = ""
Dim candidates(3), i
candidates(0) = localAppData & "\Programs\nodejs\node.exe"
candidates(1) = userProfile & "\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
candidates(2) = "C:\Program Files\nodejs\node.exe"
candidates(3) = "node.exe"

For i = 0 To 3
    If candidates(i) = "node.exe" Or fso.FileExists(candidates(i)) Then
        nodeExe = candidates(i)
        Exit For
    End If
Next

If fso.FileExists(daemonJs) And nodeExe <> "" Then
    shell.Run """" & nodeExe & """ """ & daemonJs & """", 0, False
End If
