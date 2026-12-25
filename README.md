# Familienablage

Dokumente mit dem Handy scannen, automatisch erkennen lassen und sortiert in Google Drive ablegen. Hintergründe stehen in [KONZEPT.md](KONZEPT.md).

## Ausprobieren ohne Konten

```bash
npm install
npm run dev
```

Google und die KI sind dabei simuliert. Die Erkennung liefert immer dasselbe Beispiel, nach dem Beenden ist alles weg.

## Einrichten auf netcup (einmalig)

Voraussetzung: Webhosting 4000 oder 8000 (Node.js). Im Hauptverzeichnis liegt die fertig gebaute App, auf dem Server ist kein Build nötig. Der Quellcode steht in `quelle/`.

### 1. App über Git holen

In Plesk:

1. Subdomain anlegen, zum Beispiel `scan.eure-domain.de`, mit Let's-Encrypt-Zertifikat und Weiterleitung auf HTTPS.
2. Bei der Subdomain **Git** öffnen und das Repository hinzufügen: `https://github.com/PeterMiller91/docscanner.git`. Es ist öffentlich, ein Schlüssel ist nicht nötig. Wird es später privat, die SSH-Adresse nehmen und den Schlüssel aus Plesk in GitHub unter Settings > Deploy keys eintragen.
3. Branch `main` wählen. Als Ziel den Ordner der Subdomain nehmen, zum Beispiel `/scan.eure-domain.de`.

### 2. Node.js einschalten

Bei der Subdomain **Node.js** öffnen:

| Feld | Wert |
|---|---|
| Node.js-Version | 20 oder neuer (mindestens 20.12) |
| Anwendungsmodus | production |
| Anwendungsstamm | `/scan.eure-domain.de` |
| Dokumentenstamm | `/scan.eure-domain.de/public` |
| Startdatei | `app.js` |

Hat Plesk die App schon einmal als Vite-Webseite eingerichtet (Meldung „Der Build hat keine index.html erzeugt“), unter Node.js den Bereitstellungs-Assistenten erneut ausführen oder die Werte oben von Hand eintragen. Einen Build-Schritt braucht die App nicht.

**Zwischenstand prüfen:** `https://scan.eure-domain.de/?test` auf beiden Handys öffnen und einen Brief fotografieren. Das geht ohne Anmeldung und ohne die nächsten Schritte.

### 3. Google

In der [Google Cloud Console](https://console.cloud.google.com/):

1. Neues Projekt anlegen, **Google Drive API** und **Google Sheets API** aktivieren.
2. Zustimmungsbildschirm: Nutzertyp „Extern“, Bereiche `openid`, `email` und `.../auth/drive.file`.
3. Veröffentlichungsstatus auf **„In production“** stellen. Bei „Testing“ läuft der Zugang nach 7 Tagen ab.
4. OAuth-Client vom Typ „Webanwendung“ anlegen, Weiterleitungs-URI: `https://scan.eure-domain.de/api/oauth/callback`

### 4. Einstellungen

1. Startseite der App öffnen. Sie nennt den genauen Pfad, an dem die Einstellungen erwartet werden, normalerweise `scan-ablage/einstellungen.env` im Hauptverzeichnis des Webhostings, **neben** `httpdocs`.
2. Diese Datei im Plesk-Dateimanager anlegen, Vorlage: [.env.example](.env.example)
3. Startseite neu laden. Fehlt noch etwas, steht es dort.

Der Ordner `scan-ablage` enthält auch die Daten der App. Er darf nie in einem öffentlich erreichbaren Ordner liegen und **nie ins Git**, denn dieses Repository ist öffentlich. Soll er woanders liegen, in Plesk die Umgebungsvariable `DATEN_ORDNER` setzen.

### 5. Loslegen

1. Der Inhaber (erste Adresse in `NUTZER`) meldet sich an und tippt auf „Google Drive verbinden“. Dabei entstehen Ordner und Register, und der Ordner wird für den zweiten Nutzer freigegeben.
2. Seite auf beiden Handys in Chrome zum Startbildschirm hinzufügen.

## Aktualisieren

In Plesk bei **Git** auf „Pull“ klicken, oder per SSH im Repository `git pull`. Jede neue Version ändert `tmp/restart.txt`, dadurch startet die App von selbst neu. Falls nicht: in Plesk bei Node.js „App neu starten“.

Wer nach jedem Push automatisch aktualisieren will, trägt die Webhook-Adresse aus den Plesk-Git-Einstellungen in GitHub unter Settings > Webhooks ein.

## Gut zu wissen

- **Kategorien ändern:** im Sheet `Dokumentenregister`, Blatt `Kategorien`. Beim Umbenennen entsteht ein neuer Ordner, alte Dateien bleiben im bisherigen.
- **Spalten im Blatt `Dokumente`** nicht verschieben, die App liest sie nach Position. Sortieren ist in Ordnung.
- **Einstellungen ändern:** danach in Plesk die App neu starten.
- **Schlüssel ändern:** Ein neuer `SITZUNGS_SCHLUESSEL` meldet alle ab, und Drive muss neu verbunden werden.
- **KI sieht höchstens 10 Seiten** pro Dokument. Das PDF enthält immer alle, maximal 30.
- **Ungesendete Scans** liegen auf dem Handy und werden nach dem Senden dort gelöscht. Browserdaten also nicht löschen, solange etwas offen ist.
- **Seitenbilder** liegen bis zum Ablegen oder Verwerfen auf dem netcup-Server und werden dann gelöscht.
- **Sicherung:** Dokumente und Register liegen in Drive. In `scan-ablage` liegen nur Einstellungen, der verschlüsselte Google-Zugang und ungeprüfte Scans.

## Entwicklung

```bash
cd quelle && npm ci
npm test         # Server, Abläufe und KI-Anfrage gegen simulierte Dienste
npm run build    # Typprüfung, danach neue fertige App im Hauptverzeichnis
```

Nach Änderungen immer `npm run build` ausführen und die geänderten Dateien im Hauptverzeichnis mit einchecken, sonst kommt auf dem Server nichts Neues an.

| Ordner | Inhalt |
|---|---|
| `quelle/src/` | Oberfläche |
| `quelle/server/` | Anmeldung, Drive, Erkennung, Ablage |
| `quelle/shared/` | Felder, Kategorien, Dateinamen |
| `app.js`, `web/` | Fertige App für den Server, erzeugt durch `npm run build` |
| `quelle/dev/` | Simulierte Dienste für Tests und Demo |
