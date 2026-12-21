# Bot Launcher

Kleiner Windows-Launcher für headless Minecraft-Java-Bots auf eigenen oder freigegebenen Servern.

## Start

1. Öffne `Start Bot Launcher.bat`.
2. Beim ersten Start werden Mineflayer und SOCKS5-Unterstützung eingerichtet.
3. Öffne „Vorhandenes Microsoft-Konto verbinden“ und klicke auf „Mit Microsoft verbinden“.
4. Melde dich über den angezeigten Microsoft-Link und Gerätecode mit deinem bestehenden Konto an. Der Launcher zeigt danach den Minecraft-Profilnamen.
5. Konfiguriere anschließend den SOCKS5-Endpunkt und die Server-IP.

Node.js 22 oder neuer wird benötigt. Das Startskript prüft die Version und bietet auf Windows 11 die Installation von Node.js LTS über `winget` an.
Beim Start beendet die BAT-Datei zuerst vorhandene Bot-Launcher-Instanzen und schließt offene Launcher-Fenster. Wenn Port 3210 durch ein anderes Programm belegt ist, wählt der Launcher automatisch den nächsten freien Port und öffnet die passende Adresse.

## Verbindungen

- Unterstützt Minecraft Java 1.21.11.
- Der Bot verbindet sich ohne ein gerendertes Minecraft-Fenster. Die Client-Sichtweite ist auf zwei Chunks gesetzt.
- Das Microsoft-Konto lässt sich direkt verbinden, bevor Server-IP oder Proxy eingetragen werden.
- Nach dem Laden der Welt sendet der Bot den eingestellten Befehl, standardmäßig `/afk`.
- Nach einem Verbindungsabbruch folgen bis zu drei Wiederverbindungsversuche. Bleiben sie erfolglos, zeigt die Oberfläche eine Fehlermeldung und – nach Freigabe durch den Browser – eine Benachrichtigung.
- Für mehrere gleichzeitige Konten muss jedem Konto ein eigener SOCKS5-Endpunkt zugeordnet sein. Der Launcher blockiert identische Host-Port-Endpunkte und verlangt beim Start aller Konten für jedes Konto einen Eintrag.
- Der Launcher baut keine VPN-Tunnel beim Anbieter auf. Trage hier SOCKS5-Endpunkte ein, die von deinen VPN-Tunneln oder einem Proxy-Dienst bereitgestellt werden. Verschiedene Endpunkte können trotzdem dieselbe Exit-IP verwenden; bestätige beim Anbieter, dass die tatsächlichen Exit-IPs verschieden sind.

## Lokale Daten

Die Oberfläche lauscht nur auf `127.0.0.1`. Kontonamen und Verbindungsangaben liegen unter `%LOCALAPPDATA%\BotLauncher\config.json`. Mineflayer speichert die Microsoft-Anmeldedaten im Unterordner `auth`. Die Microsoft-E-Mail wird im Launcher nicht erfasst; das Microsoft-Passwort wird nur auf der Microsoft-Anmeldeseite eingegeben. SOCKS5-Passwörter bleiben im Arbeitsspeicher und müssen nach dem Schließen des Launchers erneut eingegeben werden.

## Hinweise

Der AFK-Befehl funktioniert nur, wenn der Server `/afk` unterstützt und das Konto den Befehl ausführen darf. Ein headless Bot braucht deutlich weniger Grafikleistung als ein sichtbarer Spielclient, nutzt aber weiterhin Netzwerk- und CPU-Leistung.
