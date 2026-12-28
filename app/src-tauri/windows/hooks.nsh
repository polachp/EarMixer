; EarShotMixer registers a logon task for "Start with Windows" (src/autostart.rs). It has to go when
; the app goes, or Windows keeps trying to start an exe that no longer exists.
;
; Not during an update: the installer runs this uninstaller first, and deleting the task there
; would silently switch "Start with Windows" off with every new version.
;
; The EarShotMixer audio device stays installed. Removing a driver needs administrator rights, which
; this per-user uninstaller doesn't have. Device Manager lists it as "FxSound Audio Enhancer", once
; per channel; Settings > Removing EarShotMixer says so.
!macro NSIS_HOOK_PREUNINSTALL
  ${If} $UpdateMode <> 1
    ; People uninstall while the app runs. Closing it from here ends its watchdog too, so Windows would go on playing into
    ; a device nobody listens to. The app is ended first, then a watchdog of our own hands the output back; it waits for
    ; process 0, which is never there.
    !insertmacro CheckIfAppIsRunning "${MAINBINARYNAME}.exe" "${PRODUCTNAME}"
    ExecWait '"$INSTDIR\${MAINBINARYNAME}.exe" --watchdog 0 "$APPDATA\${BUNDLEID}\handback.json"'
    nsExec::Exec 'schtasks.exe /Delete /TN "EarShotMixer" /F'
    Pop $0
  ${EndIf}
!macroend
