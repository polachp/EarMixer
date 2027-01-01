; EarMixer registers a logon task for "Start with Windows" (src/autostart.rs). It has to go when
; the app goes, or Windows keeps trying to start an exe that no longer exists.
;
; Not during an update: the installer runs this uninstaller first, and deleting the task there
; would silently switch "Start with Windows" off with every new version.
;
; The EarMixer audio device stays installed. Removing a driver needs administrator rights, which
; this per-user uninstaller doesn't have. Device Manager lists it as "FxSound Audio Enhancer", once
; per channel; Settings > Removing EarMixer says so.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ; People uninstall while the app runs. Closing it from here ends its watchdog too, so Windows would go on playing into
    ; a device nobody listens to. The app is ended first, then a watchdog of our own hands the output back; it waits for
    ; process 0, which is never there.
    !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --watchdog 0 "$APPDATA\${BUNDLEID}\handback.json"'
    nsExec::Exec 'schtasks.exe /Delete /TN "EarMixer" /F'
    Pop $0
    ; Still there when EarMixer was installed over EarShotMixer and never started.
    nsExec::Exec 'schtasks.exe /Delete /TN "EarShotMixer" /F'
    Pop $0
  ${EndIf}
!macroend

; The app was EarShotMixer until issue #195, which to Windows is another program. Its install goes here, closed and with
; the Windows output handed back as above. /UPDATE makes its uninstaller leave the logon task, which the app takes over at
; its first start (src/lib.rs), and the shortcuts, which are replaced below. The saved settings stay where they are: the app
; copies them (src/legacy.rs).
!macro NSIS_HOOK_PREINSTALL
  ReadRegStr $R9 HKCU "Software\earshotmixer\EarShotMixer" ""
  ${If} $R9 != ""
  ${AndIf} ${FileExists} "$R9\EarShotMixer.exe"
    !insertmacro CheckIfAppIsRunning "EarShotMixer.exe" "EarShotMixer"
    ExecWait '"$R9\EarShotMixer.exe" --watchdog 0 "$APPDATA\dev.earshotmixer.app\handback.json"'
    ExecWait '"$R9\uninstall.exe" /S /UPDATE _?=$R9' ; with _?= it is waited for, and can't delete itself
    Delete "$R9\uninstall.exe"
    RMDir "$R9"
    DeleteRegKey HKCU "Software\earshotmixer\EarShotMixer"
    DeleteRegKey /ifempty HKCU "Software\earshotmixer"
  ${EndIf}
!macroend

!macro REPLACE_OLD_SHORTCUT folder
  ${If} ${FileExists} "${folder}\EarShotMixer.lnk"
    !insertmacro UnpinShortcut "${folder}\EarShotMixer.lnk"
    Delete "${folder}\EarShotMixer.lnk"
    CreateShortcut "${folder}\${PRODUCTNAME}.lnk" "$INSTDIR\${MAINBINARYNAME}.exe"
    !insertmacro SetLnkAppUserModelId "${folder}\${PRODUCTNAME}.lnk"
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro REPLACE_OLD_SHORTCUT "$SMPROGRAMS"
  !insertmacro REPLACE_OLD_SHORTCUT "$DESKTOP"
!macroend
