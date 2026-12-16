; Libera o Aliber Painel no Firewall do Windows (celulares e outros computadores
; da loja abrem o painel pela porta 8790; se ela estiver ocupada, as seguintes).
!macro customInstall
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Aliber Painel"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Aliber Painel" dir=in action=allow program="$INSTDIR\AliberPainel.exe" enable=yes profile=any'
  nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Aliber Painel portas"'
  nsExec::ExecToLog 'netsh advfirewall firewall add rule name="Aliber Painel portas" dir=in action=allow protocol=TCP localport=8790-8799 enable=yes profile=any'
!macroend

!macro customUnInstall
  ${ifNot} ${isUpdated}
    nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Aliber Painel"'
    nsExec::ExecToLog 'netsh advfirewall firewall delete rule name="Aliber Painel portas"'
  ${endIf}
!macroend
