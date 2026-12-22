; J-Cosmos V2.0.0 — Official Windows Installer (Desktop Edition + Screen Saver Edition)
; © Designed by Jimmy Lin

#define MyAppName "J-Cosmos"
#define MyAppVersion "2.0.0"
#define MyAppPublisher "Jimmy Lin"
#define MyAppCopyright "© Designed by Jimmy Lin"
#define MyAppURL "https://jimmy-508.github.io/J-Cosmos/"
#define StagingDir "..\out\staging"

[Setup]
AppId={{8D6B4F30-9A12-4E42-9C7A-7F18C2E92000}
AppName={#MyAppName}
AppVersion={#MyAppVersion}
AppVerName={#MyAppName} {#MyAppVersion}
AppPublisher={#MyAppPublisher}
AppPublisherURL={#MyAppURL}
AppSupportURL={#MyAppURL}
AppUpdatesURL=https://github.com/jimmy-508/J-Cosmos/releases
AppCopyright={#MyAppCopyright}
VersionInfoVersion=2.0.0.0
VersionInfoCompany={#MyAppPublisher}
VersionInfoCopyright={#MyAppCopyright}
VersionInfoProductName={#MyAppName}
VersionInfoProductVersion=2.0.0
VersionInfoDescription=J-Cosmos Windows 桌面探索版與沉浸式動態螢幕保護程式安裝程式

DefaultDirName={autopf}\{#MyAppName}
DefaultGroupName={#MyAppName}
AllowNoIcons=yes
LicenseFile=LICENSE.txt
InfoAfterFile=README-Windows.txt
SetupIconFile=..\assets\J-Cosmos.ico
UninstallDisplayIcon={app}\J-Cosmos.ico
UninstallDisplayName={#MyAppName} {#MyAppVersion}

OutputDir=..\out
OutputBaseFilename=J-Cosmos-Setup
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0.17763

; Default to per-machine install (enables System32 J-Cosmos.scr registration),
; while allowing non-admin per-user install via dialog or /CURRENTUSER
PrivilegesRequired=admin
PrivilegesRequiredOverridesAllowed=dialog

; LZMA2 solid compression deduplicates shared .NET runtime & 2K/8K cosmic textures!
Compression=lzma2/max
SolidCompression=yes
WizardStyle=modern
DisableProgramGroupPage=auto

[Languages]
Name: "english"; MessagesFile: "compiler:Default.isl"

[Types]
Name: "full"; Description: "兩者同時安裝（完整桌面版 ＋ 螢幕保護程式）"
Name: "desktop"; Description: "僅安裝完整桌面版（J-Cosmos.exe）"
Name: "screensaver"; Description: "僅安裝螢幕保護程式（J-Cosmos.scr）"
Name: "custom"; Description: "自訂安裝"; Flags: iscustom

[Components]
Name: "desktop"; Description: "J-Cosmos 完整桌面版（自由探索、時間控制、自動漫遊與完整設定）"; Types: full desktop
Name: "screensaver"; Description: "J-Cosmos 螢幕保護程式（純粹沉浸式動態螢保，支援 /s /p /c）"; Types: full screensaver

[Tasks]
Name: "desktopicon"; Description: "建立桌面捷徑（J-Cosmos 完整桌面版）"; GroupDescription: "其他圖示："; Components: desktop

[Files]
; Shared icon, license, readme & unified offline 3D cosmic resources (textures, fonts, shaders)
Source: "{#StagingDir}\J-Cosmos.ico"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StagingDir}\LICENSES.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StagingDir}\README-Windows.txt"; DestDir: "{app}"; Flags: ignoreversion
Source: "{#StagingDir}\assets\*"; DestDir: "{app}\assets"; Components: desktop or screensaver; Flags: ignoreversion recursesubdirs createallsubdirs

; Desktop Edition (J-Cosmos.exe)
Source: "{#StagingDir}\J-Cosmos.exe"; DestDir: "{app}"; Components: desktop; Flags: ignoreversion

; Screen Saver Edition (J-Cosmos.scr)
Source: "{#StagingDir}\J-Cosmos.scr"; DestDir: "{app}"; Components: screensaver; Flags: ignoreversion

; Register in Windows System32 so "J-Cosmos" appears in Windows Screen Saver Settings dropdown
; (ONLY when installed with Administrator privileges; never alters user's active screensaver or timeout!)
Source: "{#StagingDir}\J-Cosmos.scr"; DestDir: "{sys}"; Components: screensaver; Check: IsAdminInstallMode; Flags: ignoreversion uninsrestartdelete

[Registry]
; Record InstallDir so J-Cosmos.scr (when launched from C:\Windows\System32) always locates {app}\assets\screensaver\
Root: HKLM; Subkey: "Software\J-Cosmos"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Check: IsAdminInstallMode; Flags: uninsdeletekey
Root: HKLM; Subkey: "Software\J-Cosmos"; ValueType: string; ValueName: "Version"; ValueData: "{#MyAppVersion}"; Check: IsAdminInstallMode; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\J-Cosmos"; ValueType: string; ValueName: "InstallDir"; ValueData: "{app}"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\J-Cosmos"; ValueType: string; ValueName: "Version"; ValueData: "{#MyAppVersion}"; Flags: uninsdeletekey

[Icons]
Name: "{group}\J-Cosmos"; Filename: "{app}\J-Cosmos.exe"; IconFilename: "{app}\J-Cosmos.ico"; Components: desktop; Comment: "J-Cosmos 即時 3D 宇宙探索桌面版"
Name: "{group}\J-Cosmos 螢幕保護程式資訊"; Filename: "{app}\J-Cosmos.scr"; Parameters: "/c"; IconFilename: "{app}\J-Cosmos.ico"; Components: screensaver; Comment: "檢視 J-Cosmos 螢幕保護程式資訊"
Name: "{group}\開啟 Windows 螢幕保護程式設定"; Filename: "{sys}\control.exe"; Parameters: "desk.cpl,,@screensaver"; IconFilename: "{app}\J-Cosmos.ico"; Components: screensaver; Comment: "開啟 Windows 螢幕保護程式設定視窗"
Name: "{group}\使用說明與授權資訊"; Filename: "{app}\README-Windows.txt"; IconFilename: "{app}\J-Cosmos.ico"
Name: "{group}\解除安裝 J-Cosmos"; Filename: "{uninstallexe}"; IconFilename: "{app}\J-Cosmos.ico"
Name: "{autodesktop}\J-Cosmos"; Filename: "{app}\J-Cosmos.exe"; IconFilename: "{app}\J-Cosmos.ico"; Tasks: desktopicon; Components: desktop; Comment: "J-Cosmos 即時 3D 宇宙探索桌面版"

[Run]
Filename: "{app}\J-Cosmos.exe"; Description: "啟動 J-Cosmos 完整桌面版"; Components: desktop; Flags: nowait postinstall skipifsilent
Filename: "{sys}\control.exe"; Parameters: "desk.cpl,,@screensaver"; Description: "開啟 Windows 螢幕保護程式設定（手動選擇 J-Cosmos，不會自動覆蓋原設定）"; Components: screensaver; Flags: nowait postinstall skipifsilent unchecked

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\J-Cosmos\WebView2Desktop"
Type: filesandordirs; Name: "{localappdata}\J-Cosmos\WebView2ScreenSaver"

[Code]
const
  WebView2Guid = '{F3017226-FE2A-4295-8BDF-00C3A9A7E4C5}';

function HasWebView2Value(RootKey: Integer; SubKey: String): Boolean;
var
  Ver: String;
begin
  Result := RegQueryStringValue(RootKey, SubKey, 'pv', Ver) and (Length(Trim(Ver)) > 0) and (Ver <> '0.0.0.0');
end;

function IsWebView2Installed(): Boolean;
begin
  Result :=
    HasWebView2Value(HKLM64, 'SOFTWARE\WOW6432Node\Microsoft\EdgeUpdate\Clients\' + WebView2Guid) or
    HasWebView2Value(HKLM32, 'SOFTWARE\Microsoft\EdgeUpdate\Clients\' + WebView2Guid) or
    HasWebView2Value(HKCU, 'Software\Microsoft\EdgeUpdate\Clients\' + WebView2Guid);
end;

function InitializeSetup(): Boolean;
var
  OfflineInstaller: String;
  ResultCode: Integer;
  PromptRes: Integer;
begin
  Result := True;

  if not IsWebView2Installed() then
  begin
    // Check if an offline WebView2 standalone installer was placed alongside J-Cosmos-Setup.exe
    OfflineInstaller := ExpandConstant('{src}\MicrosoftEdgeWebView2RuntimeInstallerX64.exe');
    if FileExists(OfflineInstaller) then
    begin
      if WizardSilent() then
      begin
        Exec(OfflineInstaller, '/silent /install', '', SW_HIDE, ewWaitUntilTerminated, ResultCode);
      end
      else
      begin
        PromptRes := MsgBox(
          '偵測到系統尚未安裝 Microsoft Edge WebView2 執行階段。' + #13#10 +
          '在安裝目錄旁已找到離線安裝包（MicrosoftEdgeWebView2RuntimeInstallerX64.exe），是否立即離線安裝 WebView2？',
          mbConfirmation, MB_YESNO);
        if PromptRes = IDYES then
        begin
          Exec(OfflineInstaller, '/install', '', SW_SHOWNORMAL, ewWaitUntilTerminated, ResultCode);
        end;
      end;
    end
    else if not WizardSilent() then
    begin
      MsgBox(
        '偵測到此電腦尚未安裝 Microsoft Edge WebView2 執行階段。' + #13#10 + #13#10 +
        'J-Cosmos 將繼續完成安裝，但首次執行前請先安裝 WebView2 執行階段：' + #13#10 +
        '• 離線環境：請從微軟官網下載「Evergreen Standalone Installer (x64)」離線安裝包並安裝。' + #13#10 +
        '• 官方網址：https://developer.microsoft.com/zh-tw/microsoft-edge/webview2/',
        mbInformation, MB_OK);
    end;
  end;
end;
