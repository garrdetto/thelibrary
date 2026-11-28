' Runs the PC image worker with no window. Windows Task Scheduler starts this at sign-in and every five minutes; a second copy exits at once.
Set files = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
here = files.GetParentFolderName(WScript.ScriptFullName)
shell.CurrentDirectory = files.GetAbsolutePathName(files.BuildPath(here, "..\.."))
shell.Run "node ""scripts\pc-bridge\image-worker.mjs""", 0, False
