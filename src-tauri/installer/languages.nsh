; The generated StudioLocales macro uses the same order when populating and saving.
!include "nsDialogs.nsh"
Var StudioList
Var StudioCatalog
Var StudioSearch
Var StudioSearchLabel
Var StudioCount
Var StudioHelp
Var StudioEmpty
Var StudioLocale
Var StudioIndex
Var StudioChosen
Var StudioMissing
Var StudioTitle
Var StudioHint
Var StudioPrimaryLabel
Var StudioPrimary
Var StudioActive

!macro StudioStrings title hint search empty primary required
  StrCpy $StudioTitle "${title}"
  StrCpy $StudioHint "${hint}"
  StrCpy $StudioSearchLabel "${search}"
  StrCpy $StudioEmpty "${empty}"
  StrCpy $StudioPrimaryLabel "${primary}"
  StrCpy $StudioMissing "${required}"
!macroend

!macro AddStudioLocale index tag label
  ${NSD_LB_AddString} $StudioCatalog "${label}  (${tag})"
  ${If} $StudioLocale == "${tag}"
    StrCpy $StudioIndex ${index}
  ${EndIf}
!macroend

!macro FilterStudioLocale index tag label
  StrCpy $0 ${index}
  StrCpy $1 "${tag}"
  Call StudioFilterRow
!macroend

!macro CollectStudioLocale index tag label
  SendMessage $StudioCatalog ${LB_GETSEL} ${index} 0 $0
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
    Pop $StudioHelp
    SetCtlColors $StudioHelp 6D2130 transparent
    ${NSD_CreateLabel} 0 26u 35% 17u "$StudioSearchLabel"
    Pop $0
    ${NSD_CreateText} 36% 24u 46% 14u ""
    Pop $StudioSearch
    ${NSD_CreateLabel} 85% 26u 15% 13u ""
    Pop $StudioCount
    SetCtlColors $StudioCount 6D2130 transparent

    ; The non-visible catalog holds every selection in registry order.
    ; Each filtered row refers to its catalog index through LB_SETITEMDATA.
    nsDialogs::CreateControl LISTBOX ${WS_CHILD}|${LBS_MULTIPLESEL} 0 0 0 1u 1u ""
    Pop $StudioCatalog
    StrCpy $StudioIndex ${STUDIO_ENGLISH_INDEX}
    !insertmacro StudioLocales AddStudioLocale
    SendMessage $StudioCatalog ${LB_SETSEL} 1 $StudioIndex

    nsDialogs::CreateControl LISTBOX ${DEFAULT_STYLES}|${WS_TABSTOP}|${WS_VSCROLL}|${LBS_NOTIFY}|${LBS_MULTIPLESEL}|${LBS_NOINTEGRALHEIGHT} ${WS_EX_CLIENTEDGE} 0 44u 100% 68u ""
    Pop $StudioList
    Call StudioFilterList
    SendMessage $StudioList ${LB_SETCARETINDEX} $StudioIndex 0
    ${NSD_CreateLabel} 0 119u 48% 20u "$StudioPrimaryLabel"
    Pop $0
    SetCtlColors $0 6D2130 transparent
    ${NSD_CreateDropList} 50% 117u 50% 100u ""
    Pop $StudioPrimary
    Call StudioRefreshPrimary
    ${NSD_OnChange} $StudioSearch StudioSearchChanged
    ${NSD_OnChange} $StudioList StudioSelectionChanged
  FunctionEnd

  Function StudioSearchChanged
    Pop $0 ; notifying edit
    Call StudioFilterList
  FunctionEnd

  Function StudioFilterList
    ${NSD_GetText} $StudioSearch $5
    ${NSD_LB_Clear} $StudioList
    !insertmacro StudioLocales FilterStudioLocale
    ${NSD_LB_GetCount} $StudioList $0
    ${If} $0 == 0
      ${NSD_SetText} $StudioHelp "$StudioEmpty"
    ${Else}
      ${NSD_SetText} $StudioHelp "$StudioHint"
    ${EndIf}
  FunctionEnd

  Function StudioFilterRow
    ; $0 is the catalog index, $1 the tag, $5 the untouched query.
    ${NSD_LB_GetItemText} $StudioCatalog $0 $2
    ${If} $5 != ""
      ; Match the autonym, tag and Windows-localized name, ignoring case
      ; and accents (FIND_FROMSTART | NORM_IGNORECASE | NORM_IGNORENONSPACE).
      System::Call 'kernel32::GetLocaleInfoEx(w r1, i 2, w .r3, i 256) i.r4'
      ${If} $4 == 0
        StrCpy $3 ""
      ${EndIf}
      StrCpy $3 "$2 $3"
      System::Call 'kernel32::FindNLSStringEx(p 0, i 0x00400003, w r3, i -1, w r5, i -1, p 0, p 0, p 0, p 0) i.r4'
      ${If} $4 == -1
        Return
      ${EndIf}
    ${EndIf}
    SendMessage $StudioList ${LB_ADDSTRING} 0 "STR:$2" $3
    ${NSD_LB_SetItemData} $StudioList $3 $0
    SendMessage $StudioCatalog ${LB_GETSEL} $0 0 $4
    SendMessage $StudioList ${LB_SETSEL} $4 $3
  FunctionEnd

  Function StudioSelectionChanged
    Pop $0 ; notifying list
    ; Update just the visible rows. Filtered-out selections remain intact.
    ${NSD_LB_GetCount} $StudioList $1
    IntOp $1 $1 - 1
    ${For} $2 0 $1
      ${NSD_LB_GetItemData} $StudioList $2 $3
      SendMessage $StudioList ${LB_GETSEL} $2 0 $4
      SendMessage $StudioCatalog ${LB_SETSEL} $4 $3
    ${Next}
    Call StudioRefreshPrimary
  FunctionEnd

  Function StudioRefreshPrimary
    ; Remember the registry index, not the position in the filtered dropdown.
    ${NSD_CB_GetSelectionIndex} $StudioPrimary $0
    ${If} $0 != -1
      ${NSD_CB_GetItemData} $StudioPrimary $0 $StudioIndex
    ${EndIf}
    ${NSD_CB_Clear} $StudioPrimary
    ${NSD_LB_GetCount} $StudioCatalog $1
    IntOp $1 $1 - 1
    ${For} $2 0 $1
      SendMessage $StudioCatalog ${LB_GETSEL} $2 0 $0
      ${If} $0 == 1
        ${NSD_LB_GetItemText} $StudioCatalog $2 $3
        SendMessage $StudioPrimary ${CB_ADDSTRING} 0 "STR:$3" $4
        ${NSD_CB_SetItemData} $StudioPrimary $4 $2
        ${If} $StudioIndex == $2
          ${NSD_CB_SetSelectionIndex} $StudioPrimary $4
        ${EndIf}
      ${EndIf}
    ${Next}
    ${NSD_CB_GetCount} $StudioPrimary $0
    ${NSD_LB_GetCount} $StudioCatalog $1
    ${NSD_SetText} $StudioCount "$0 / $1"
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
