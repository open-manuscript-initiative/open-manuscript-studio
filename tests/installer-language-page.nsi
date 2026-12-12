; Exercise the actual NSIS controls and handoff without installing Studio.
Unicode true
RequestExecutionLevel user
!include "MUI2.nsh"
!include "../src-tauri/installer/generated/setup.nsh"

Var PassiveMode
Var UpdateMode
Var ExistingVersion
Var TestId
!define BUNDLEID "omi-studio-installer-test-$TestId"
Name "Studio interface language test"
OutFile "installer-language-test.exe"
Page custom ExerciseLanguagePage
!insertmacro MUI_PAGE_INSTFILES
!insertmacro NSIS_HOOK_PREFINISHPAGE
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_LANGUAGE "English"
Section
  StrCpy $PassiveMode 0
  StrCpy $UpdateMode 0
  StrCpy $ExistingVersion ""
SectionEnd

; LB_SETSEL alone does not notify the parent. Send the same LBN_SELCHANGE
; notification as a mouse click so this also exercises the event binding.
!macro choose text selected
  ${NSD_LB_FindStringExact} $StudioList "${text}" $6
  ${If} $6 == -1
    Quit
  ${EndIf}
  SendMessage $StudioList ${LB_SETSEL} ${selected} $6
  System::Call 'user32::GetDlgCtrlID(p $StudioList) i.r7'
  System::Call 'user32::GetParent(p $StudioList) p.r8'
  IntOp $7 $7 | 0x10000
  SendMessage $8 ${WM_COMMAND} $7 $StudioList
!macroend

!macro check count expected
  ${NSD_CB_GetCount} $StudioPrimary $6
  ${NSD_GetText} $StudioPrimary $7
  ${If} $6 != ${count}
  ${OrIf} $7 != "${expected}"
    Quit
  ${EndIf}
!macroend

Function ExerciseLanguagePage
  SetErrorLevel 1
  System::Call 'kernel32::GetCurrentProcessId() i.s'
  Pop $TestId
  StrCpy $StudioLocale "hu"
  Call StudioLanguageControls
  ${If} $StudioPrimaryLabel != "Alapértelmezett nyelv"
    Quit
  ${EndIf}
  SetErrorLevel 2
  !insertmacro check 1 "Magyar  (hu)"
  !insertmacro choose "Magyar  (hu)" 0
  !insertmacro check 0 ""
  SetErrorLevel 3
  !insertmacro choose "Magyar  (hu)" 1
  !insertmacro choose "Deutsch  (de)" 1
  !insertmacro check 2 "Magyar  (hu)"
  ${NSD_CB_SetSelectionIndex} $StudioPrimary 0
  !insertmacro choose "English  (en)" 1
  !insertmacro check 3 "Deutsch  (de)"
  SetErrorLevel 4
  !insertmacro choose "Deutsch  (de)" 0
  !insertmacro check 2 "English  (en)"
  !insertmacro choose "Deutsch  (de)" 1
  !insertmacro check 3 "English  (en)"
  SetErrorLevel 5
  Call StudioLanguageLeave
  FileOpen $0 "$LOCALAPPDATA\${BUNDLEID}\installer-ui-languages.txt" r
  FileRead $0 $1
  FileClose $0
  Delete "$LOCALAPPDATA\${BUNDLEID}\installer-ui-languages.txt"
  RMDir "$LOCALAPPDATA\${BUNDLEID}"
  ${If} $1 == '{"active":"en","locales":["de","en","hu"]}'
    SetErrorLevel 0
  ${EndIf}
  Quit
FunctionEnd
