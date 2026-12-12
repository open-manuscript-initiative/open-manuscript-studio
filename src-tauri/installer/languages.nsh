; The generated StudioLocales macro expands the same ordered set for both operations.
!include "nsDialogs.nsh"
Var StudioList
Var StudioLocale
Var StudioIndex
Var StudioChosen
Var StudioMissing

!macro AddStudioLocale index tag label
  ${NSD_LB_AddString} $StudioList "${label}  (${tag})"
  ${If} $StudioLocale == "${tag}"
    StrCpy $StudioIndex ${index}
  ${EndIf}
!macroend

!macro CollectStudioLocale index tag label
  SendMessage $StudioList ${LB_GETSEL} ${index} 0 $0
  ${If} $0 == 1
    StrCpy $StudioChosen "$StudioChosen${tag},"
  ${EndIf}
!macroend

; This hook runs after the files page, before Tauri's usual Finish/Run page.
!macro NSIS_HOOK_PREFINISHPAGE
  Page custom StudioLanguagePage StudioLanguageLeave
  Function StudioLanguagePage
    ${If} $PassiveMode = 1
    ${OrIf} $UpdateMode = 1
    ${OrIf} $ExistingVersion != ""
      Abort
    ${EndIf}
    IfFileExists "$LOCALAPPDATA\${BUNDLEID}\installer-ui-languages.txt" 0 +2
      Abort
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    System::Call 'kernel32::GetUserDefaultLocaleName(w .r0, i 85) i.r1'
    StrCpy $StudioLocale $0 2
    StrCpy $1 $0 3
    ${If} $1 == "fil"
      StrCpy $StudioLocale "fil"
    ${ElseIf} $StudioLocale == "zh"
      StrCpy $StudioLocale $0
    ${ElseIf} $StudioLocale == "nb"
    ${OrIf} $StudioLocale == "nn"
      StrCpy $StudioLocale "no"
    ${EndIf}

    ${If} $StudioLocale == "hu"
      !insertmacro MUI_HEADER_TEXT "A kezelőfelület nyelvei" "OMI Stúdió"
      StrCpy $2 "Kattintással több nyelvet is kijelölhet. A választást később a Beállításokban módosíthatja."
      StrCpy $StudioMissing "Jelöljön ki legalább egy nyelvet."
    ${ElseIf} $StudioLocale == "de"
      !insertmacro MUI_HEADER_TEXT "Sprachen der Benutzeroberfläche" "OMI Studio"
      StrCpy $2 "Mehrere Sprachen sind möglich. Die Auswahl kann später in den Einstellungen geändert werden."
      StrCpy $StudioMissing "Wählen Sie mindestens eine Sprache aus."
    ${Else}
      !insertmacro MUI_HEADER_TEXT "Interface languages" "OMI Studio"
      StrCpy $2 "Click one or more languages to install. You can change them later in Settings."
      StrCpy $StudioMissing "Select at least one language."
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 24u "$2"
    Pop $0
    SetCtlColors $0 6D2130 transparent
    ; A click or space toggles a row without Ctrl. Do not sort the control:
    ; row indices must match the generated registry when reading the selection.
    nsDialogs::CreateControl LISTBOX ${DEFAULT_STYLES}|${WS_TABSTOP}|${WS_VSCROLL}|${LBS_MULTIPLESEL}|${LBS_NOINTEGRALHEIGHT} ${WS_EX_CLIENTEDGE} 0 25u 100% 113u ""
    Pop $StudioList
    StrCpy $StudioIndex ${STUDIO_ENGLISH_INDEX}
    !insertmacro StudioLocales AddStudioLocale
    SendMessage $StudioList ${LB_SETSEL} 1 $StudioIndex
    SendMessage $StudioList ${LB_SETCARETINDEX} $StudioIndex 0
    nsDialogs::Show
  FunctionEnd

  Function StudioLanguageLeave
    StrCpy $StudioChosen ""
    !insertmacro StudioLocales CollectStudioLocale
    ${If} $StudioChosen == ""
      MessageBox MB_OK|MB_ICONINFORMATION "$StudioMissing"
      Abort
    ${EndIf}
    ; Only allowlisted ASCII tags, never document data or an account identifier.
    ; First launch falls back to the in-app installer if writing fails.
    CreateDirectory "$LOCALAPPDATA\${BUNDLEID}"
    ClearErrors
    FileOpen $0 "$LOCALAPPDATA\${BUNDLEID}\installer-ui-languages.txt" w
    IfErrors done
    StrCpy $StudioChosen $StudioChosen -1
    FileWrite $0 "$StudioChosen"
    FileClose $0
    done:
    ClearErrors
  FunctionEnd
!macroend
