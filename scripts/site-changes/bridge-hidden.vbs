' Runs the Site changes bridge with no window. Windows Task Scheduler starts this at sign-in and every five minutes; a second copy exits at once.
Set files = CreateObject("Scripting.FileSystemObject")
Set shell = CreateObject("WScript.Shell")
shell.CurrentDirectory = files.GetParentFolderName(WScript.ScriptFullName)
shell.Run "node ""..\site-changes\bridge.mjs"" run", 0, False
