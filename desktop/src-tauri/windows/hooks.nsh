; Lot D : règles du pare-feu Windows posées par l'installeur (installation pour tous les utilisateurs, donc élevée).
; Serveur embarqué : TCP 7443 entrant, programme stt-node.exe ; annonce mDNS : UDP 5353 entrant, programme de l'application.
; Profils Privé et Domaine seulement : jamais sur un réseau public. L'application sait reposer ces règles (autre port).

!macro NSIS_HOOK_POSTINSTALL
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="STT Cockpit"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="STT Cockpit" dir=in action=allow program="$INSTDIR\stt-node.exe" protocol=TCP localport=7443 profile=private,domain enable=yes'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="STT Cockpit mDNS"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="STT Cockpit mDNS" dir=in action=allow program="$INSTDIR\stt-cockpit.exe" protocol=UDP localport=5353 profile=private,domain enable=yes'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="STT Cockpit"'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="STT Cockpit mDNS"'
!macroend
