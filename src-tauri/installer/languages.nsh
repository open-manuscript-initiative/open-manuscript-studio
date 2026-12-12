; The generated StudioLocales macro uses the same order when populating and saving.
!include "nsDialogs.nsh"
Var StudioList
Var StudioLocale
Var StudioIndex
Var StudioChosen
Var StudioMissing
Var StudioTitle
Var StudioHint
Var StudioPrimaryLabel
Var StudioPrimary
Var StudioActive

!macro StudioStrings title hint primary required
  StrCpy $StudioTitle "${title}"
  StrCpy $StudioHint "${hint}"
  StrCpy $StudioPrimaryLabel "${primary}"
  StrCpy $StudioMissing "${required}"
!macroend

!macro AddStudioLocale index tag label
  ${NSD_LB_AddString} $StudioList "${label}  (${tag})"
  ${If} $StudioLocale == "${tag}"
    StrCpy $StudioIndex ${index}
  ${EndIf}
!macroend

!macro CollectStudioLocale index tag label
  SendMessage $StudioList ${LB_GETSEL} ${index} 0 $0
  ${If} $0 == 1
    StrCpy $StudioChosen '$StudioChosen"${tag}",'
    ${If} $StudioIndex == ${index}
      StrCpy $StudioActive "${tag}"
    ${EndIf}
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
    System::Call 'kernel32::GetUserDefaultLocaleName(w .r0, i 85) i.r1'
    StrCpy $StudioLocale $0 2
    StrCpy $1 $0 3
    ${If} $1 == "fil"
      StrCpy $StudioLocale "fil"
    ${ElseIf} $StudioLocale == "zh"
      StrCpy $1 $0 2 -2
      StrCpy $2 $0 7
      ${If} $1 == "HK"
      ${OrIf} $1 == "MO"
        StrCpy $StudioLocale "zh-HK"
      ${ElseIf} $1 == "TW"
      ${OrIf} $2 == "zh-Hant"
        StrCpy $StudioLocale "zh-TW"
      ${Else}
        StrCpy $StudioLocale "zh-CN"
      ${EndIf}
    ${ElseIf} $StudioLocale == "nb"
    ${OrIf} $StudioLocale == "nn"
      StrCpy $StudioLocale "no"
    ${EndIf}
    Call StudioLanguageControls
    nsDialogs::Show
  FunctionEnd

  Function StudioLanguageControls
    nsDialogs::Create 1018
    Pop $0
    ${If} $0 == error
      Abort
    ${EndIf}
    ${If} $StudioLocale == "he"
      nsDialogs::SetRTL 1
    ${EndIf}
    !insertmacro StudioPageCopy
    ${If} $StudioLocale == "hu"
      !insertmacro MUI_HEADER_TEXT "$StudioTitle" "OMI Stúdió"
    ${Else}
      !insertmacro MUI_HEADER_TEXT "$StudioTitle" "OMI Studio"
    ${EndIf}
    ${NSD_CreateLabel} 0 0 100% 24u "$StudioHint"
    Pop $0
    SetCtlColors $0 6D2130 transparent
    ; A click or space toggles a row without Ctrl. Keep registry order.
    nsDialogs::CreateControl LISTBOX ${DEFAULT_STYLES}|${WS_TABSTOP}|${WS_VSCROLL}|${LBS_NOTIFY}|${LBS_MULTIPLESEL}|${LBS_NOINTEGRALHEIGHT} ${WS_EX_CLIENTEDGE} 0 25u 100% 87u ""
    Pop $StudioList
    StrCpy $StudioIndex ${STUDIO_ENGLISH_INDEX}
    !insertmacro StudioLocales AddStudioLocale
    SendMessage $StudioList ${LB_SETSEL} 1 $StudioIndex
    SendMessage $StudioList ${LB_SETCARETINDEX} $StudioIndex 0
    ${NSD_CreateLabel} 0 119u 48% 20u "$StudioPrimaryLabel"
    Pop $0
    SetCtlColors $0 6D2130 transparent
    ${NSD_CreateDropList} 50% 117u 50% 100u ""
    Pop $StudioPrimary
    Call StudioRefreshPrimary
    ${NSD_OnChange} $StudioList StudioSelectionChanged
  FunctionEnd

  Function StudioSelectionChanged
    Pop $0 ; notifying list
    Call StudioRefreshPrimary
  FunctionEnd

  Function StudioRefreshPrimary
    ; Remember the registry index, not the position in the filtered dropdown.
    ${NSD_CB_GetSelectionIndex} $StudioPrimary $0
    ${If} $0 != -1
      ${NSD_CB_GetItemData} $StudioPrimary $0 $StudioIndex
    ${EndIf}
    ${NSD_CB_Clear} $StudioPrimary
    ${NSD_LB_GetCount} $StudioList $1
    IntOp $1 $1 - 1
    ${For} $2 0 $1
      SendMessage $StudioList ${LB_GETSEL} $2 0 $0
      ${If} $0 == 1
        ${NSD_LB_GetItemText} $StudioList $2 $3
        SendMessage $StudioPrimary ${CB_ADDSTRING} 0 "STR:$3" $4
        ${NSD_CB_SetItemData} $StudioPrimary $4 $2
        ${If} $StudioIndex == $2
          ${NSD_CB_SetSelectionIndex} $StudioPrimary $4
        ${EndIf}
      ${EndIf}
    ${Next}
    ${NSD_CB_GetCount} $StudioPrimary $0
    ${If} $0 == 0
      EnableWindow $StudioPrimary 0
    ${Else}
      EnableWindow $StudioPrimary 1
      ${NSD_CB_GetSelectionIndex} $StudioPrimary $0
      ${If} $0 == -1
        ${NSD_CB_SetSelectionIndex} $StudioPrimary 0
      ${EndIf}
    ${EndIf}
  FunctionEnd

  Function StudioLanguageLeave
    ${NSD_CB_GetSelectionIndex} $StudioPrimary $0
    ${NSD_CB_GetItemData} $StudioPrimary $0 $StudioIndex
    StrCpy $StudioChosen ""
    StrCpy $StudioActive ""
    !insertmacro StudioLocales CollectStudioLocale
    ${If} $StudioChosen == ""
    ${OrIf} $StudioActive == ""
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
    FileWrite $0 '{"active":"$StudioActive","locales":[$StudioChosen]}'
    FileClose $0
    done:
    ClearErrors
  FunctionEnd
!macroend
