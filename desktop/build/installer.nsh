!include "MUI2.nsh"
!include "LogicLib.nsh"
!include "nsDialogs.nsh"

!ifndef BUILD_UNINSTALLER
Var ShortcutDesktop
Var ShortcutStartMenu
Var ShortcutPageDialog
Var ShortcutDesktopCheckbox
Var ShortcutStartMenuCheckbox

!macro customInit
  StrCpy $ShortcutDesktop "1"
  StrCpy $ShortcutStartMenu "1"
  ReadRegStr $R8 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutDesktop
  ${If} $R8 == "0"
    StrCpy $ShortcutDesktop "0"
  ${EndIf}
  ReadRegStr $R8 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutStartMenu
  ${If} $R8 == "0"
    StrCpy $ShortcutStartMenu "0"
  ${EndIf}
!macroend

!macro customPageAfterChangeDir
  Page custom ShortcutPageShow ShortcutPageLeave
!macroend

Function ShortcutPageShow
  ${If} ${Silent}
    Abort
  ${EndIf}

  !insertmacro MUI_HEADER_TEXT "创建快捷方式" "选择安装完成后要创建的快捷方式。"

  nsDialogs::Create 1018
  Pop $ShortcutPageDialog
  ${If} $ShortcutPageDialog == error
    Abort
  ${EndIf}

  ${NSD_CreateCheckbox} 0 0u 100% 12u "创建桌面快捷方式"
  Pop $ShortcutDesktopCheckbox
  ${If} $ShortcutDesktop == "1"
    ${NSD_Check} $ShortcutDesktopCheckbox
  ${EndIf}

  ${NSD_CreateCheckbox} 0 18u 100% 12u "创建开始菜单快捷方式"
  Pop $ShortcutStartMenuCheckbox
  ${If} $ShortcutStartMenu == "1"
    ${NSD_Check} $ShortcutStartMenuCheckbox
  ${EndIf}

  ${NSD_CreateLabel} 0 42u 100% 24u "取消勾选后仍可从安装目录直接运行程序。"
  Pop $0

  nsDialogs::Show
FunctionEnd

Function ShortcutPageLeave
  ${NSD_GetState} $ShortcutDesktopCheckbox $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $ShortcutDesktop "1"
  ${Else}
    StrCpy $ShortcutDesktop "0"
  ${EndIf}

  ${NSD_GetState} $ShortcutStartMenuCheckbox $0
  ${If} $0 == ${BST_CHECKED}
    StrCpy $ShortcutStartMenu "1"
  ${Else}
    StrCpy $ShortcutStartMenu "0"
  ${EndIf}
FunctionEnd
!endif

!macro customInstall
  ${If} $ShortcutDesktop == "1"
    CreateShortCut "$newDesktopLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newDesktopLink" "${APP_ID}"
  ${Else}
    Delete "$newDesktopLink"
  ${EndIf}

  ${If} $ShortcutStartMenu == "1"
    CreateDirectory "$SMPROGRAMS"
    CreateShortCut "$newStartMenuLink" "$appExe" "" "$appExe" 0 "" "" "${APP_DESCRIPTION}"
    ClearErrors
    WinShell::SetLnkAUMI "$newStartMenuLink" "${APP_ID}"
  ${Else}
    Delete "$newStartMenuLink"
  ${EndIf}

  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutDesktop "$ShortcutDesktop"
  WriteRegStr SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutStartMenu "$ShortcutStartMenu"
  System::Call 'Shell32::SHChangeNotify(i 0x8000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  ${IfNot} ${isKeepShortcuts}
    ReadRegStr $R8 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutDesktop
    ${If} $R8 != "0"
      WinShell::UninstShortcut "$oldDesktopLink"
      Delete "$oldDesktopLink"
    ${EndIf}

    ReadRegStr $R8 SHELL_CONTEXT "${INSTALL_REGISTRY_KEY}" ShortcutStartMenu
    ${If} $R8 != "0"
      WinShell::UninstShortcut "$oldStartMenuLink"
      Delete "$oldStartMenuLink"
    ${EndIf}
  ${EndIf}
!macroend
