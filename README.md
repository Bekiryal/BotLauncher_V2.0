# Bot Launcher

Windows-11-Launcher für Minecraft-Java-Bots ohne Spielgrafik. Nutze ihn nur auf Servern, die du betreibst oder für die du die Erlaubnis hast.

## Start und Konto verbinden

1. Öffne `Start Bot Launcher.bat`.
2. Klicke auf **Vorhandenes Microsoft-Konto verbinden** und dann auf **Mit Microsoft verbinden**.
3. Öffne den angezeigten Microsoft-Link und bestätige dort den Gerätecode mit deinem bestehenden Konto. Das Passwort gibst du nur bei Microsoft ein.
4. Nach erfolgreicher Anmeldung erscheint dein Konto als Bot-Karte. Dort kannst du den Proxy eintragen.
5. Unter **Verbindung einrichten** trägst du Server-IP oder Hostname und Port ein. Klicke auf **Server speichern**.
6. Klicke bei einem Konto auf **Start** oder auf **Alle starten**.

## SOCKS5-Proxy einrichten

Der Launcher braucht Zugangsdaten zu einem **fertigen SOCKS5-Proxy**. Diese Daten bekommst du von einem Proxy-Anbieter oder von jemandem, der den Proxy betreibt. Ein VPN-Servername oder eine WireGuard-`.conf`-Datei reicht dafür nicht.

Lass dir für jeden Bot, den du gleichzeitig startest, diese Angaben geben:

- **Host**: Serveradresse oder IP des SOCKS5-Proxys
- **Port**: Port des Proxys; verwende den Wert des Anbieters (1080 ist nur ein häufig genutzter Standardwert)
- **Benutzer und Passwort**: nur falls der Anbieter sie verlangt
- **Exit-IP**: die öffentliche IP, über die der Proxy ins Internet geht

Trage die Angaben in der Karte des passenden Microsoft-Kontos ein:

- **Tunnel-Ort** ist nur eine eigene Bezeichnung, zum Beispiel `Niederlande 1`. Das Feld schaltet keinen VPN-Tunnel ein.
- **SOCKS5-Host** und **Port** müssen genau den Angaben des Anbieters entsprechen.
- **Proxy-Benutzer** und **Proxy-Passwort** füllst du aus, wenn sie dir gegeben wurden.
- Klicke auf **Änderungen speichern**.

Bleibt das Host-Feld leer, verbindet sich dieses Konto direkt und ohne Proxy. Das Proxy-Passwort bleibt nur bis zum Schließen des Launchers gespeichert; nach einem Neustart musst du es erneut eintragen.

Mit **Proxy entfernen** löst du die gespeicherte Proxy-Verbindung für ein Konto. Ein laufender Bot wird dabei gestoppt. Über **Start** verbindet er sich anschließend direkt. Es kann höchstens ein Konto gleichzeitig direkt verbinden, da direkte Konten dieselbe öffentliche IP verwenden würden.

Wiederhole das für jedes Konto. Für mehrere gleichzeitige Bots braucht jedes Konto einen eigenen SOCKS5-Endpunkt. Der Launcher blockiert doppelte Kombinationen aus Host und Port, kann aber nicht prüfen, ob verschiedene Endpunkte tatsächlich verschiedene öffentliche IP-Adressen haben. Bitte bestätige das beim Anbieter. SOCKS5 selbst verschlüsselt die Verbindung nicht; verwende nur einen Anbieter, dem du vertraust.

### Kostenlose EU-Proxys automatisch suchen

Klicke im Bereich **Verbindung einrichten** auf **Kostenlose EU-Proxys suchen und zuweisen** und bestätige den Sicherheitshinweis. Der Launcher lädt öffentliche SOCKS5-Kandidaten aus der [ProxyScrape-Liste](https://github.com/proxyscrape/free-proxy-list), testet sie und prüft ihre Exit-IPs über eine HTTPS-Abfrage. Nur erreichbare Proxys mit unterschiedlichen geprüften IPs werden den verbundenen Konten zugewiesen. Stoppe zuerst alle laufenden Bots.

Bei einem erkannten SOCKS5-Verbindungsfehler sucht der Launcher beim nächsten Wiederverbindungsversuch automatisch einen anderen EU-Proxy mit einer bisher nicht zugewiesenen Exit-IP. Es gibt keine Garantie, dass genug kostenlose Proxys verfügbar sind oder dass ein Proxy später dieselbe IP behält. Wenn nicht genug passende Proxys gefunden werden, bricht die Zuweisung ab.

Kostenlose öffentliche Proxys werden von fremden Personen betrieben. Sie können den Minecraft-Verkehr mitlesen, langsam sein oder jederzeit ausfallen. Die Suche ist deshalb ausdrücklich und startet erst nach deiner Bestätigung. Verwende sie nur für Server, die du betreibst oder für die du eine Erlaubnis hast.

## Proton VPN

Die von dir gezeigte Proton-Datei ist eine WireGuard-Konfiguration, **kein SOCKS5-Proxy**. Proton bietet laut eigener [Support-Seite keinen SOCKS5-Dienst](https://protonvpn.com/support/socks5) an. Du kannst die Datei deshalb nicht in `SOCKS5-Host` eintragen.

Wenn du sie mit WireGuard aktivierst, läuft der normale Internetverkehr des PCs durch diesen Proton-Tunnel. Mehrere Bots über denselben Tunnel verwenden dann dieselbe Exit-IP. Der Launcher kann WireGuard-Tunnel derzeit nicht einzelnen Bots zuweisen. Proton erklärt den WireGuard-Import in der [Windows-Anleitung](https://protonvpn.com/support/wireguard-manual-windows) und beschreibt [mehrere WireGuard-Konfigurationen](https://protonvpn.com/support/wireguard-configurations); die Zuordnung einzelner Programme hängt dort vom verwendeten Routing-Programm ab.

Der private Schlüssel war in den bereitgestellten Bildern sichtbar. Verwende diese alte Datei nicht weiter und erneuere den WireGuard-Schlüssel anhand von [Protons Anleitung zum Schlüsselwechsel](https://protonvpn.com/support/wireguard-key-rotation). Teile `.conf`-Dateien nicht öffentlich.

## Kurz zu den Bots

- Unterstützt Minecraft Java **1.21.11**.
- Bots laufen ohne gerendertes Spielbild.
- Nach dem Beitritt wird `/afk` gesendet. Der Server muss diesen Befehl unterstützen.
- Nach einem Verbindungsabbruch versucht der Bot erneut, sich zu verbinden. Die Wartezeit steigt dabei bis auf 60 Sekunden. Bei automatisch zugewiesenen kostenlosen Proxys sucht er nach einem Proxy-Fehler zusätzlich einen Ersatz. Bei einer erkannten Serversperre beendet der Launcher die Versuche und zeigt den Sperrgrund an. Der Launcher muss für die Wiederverbindung geöffnet bleiben; mit **Stop** beendest du sie ebenfalls.
- Oben zeigt **AFK gesamt** die addierte AFK-Zeit aller Konten. Der Zähler beginnt, sobald `/afk` gesendet wird, pausiert bei einer Trennung und läuft nach dem erneuten Beitritt weiter. Die Zeit bleibt bei einem Launcher-Neustart erhalten. Der Zähler kann nicht prüfen, ob der Minecraft-Server den Befehl angenommen hat.
