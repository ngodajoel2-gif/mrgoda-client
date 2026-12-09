[Setup]
AppName=MrGODA Client
AppVersion=1.0.0
DefaultDirName={localappdata}\MrGODA
DefaultGroupName=MrGODA
OutputDir=installer-output
OutputBaseFilename=MrGODA-Setup
Compression=lzma
SolidCompression=yes
PrivilegesRequired=lowest

[Files]
Source: "dist\mrgoda-launcher.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "bin\*"; DestDir: "{app}\bin"; Flags: ignoreversion skipifsourcedoesntexist

[Registry]
Root: HKCU; Subkey: "Software\Classes\mrgoda"; ValueType: string; ValueName: ""; ValueData: "URL:mrgoda Protocol"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\mrgoda"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\mrgoda\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\mrgoda-launcher.exe"" ""%1"""
