# Konzept: Dokumenten-Scanner für zwei

Stand: 25.12.2026 · Status: Stufe 1 gebaut, noch nicht mit echten Konten und Handys getestet. Einrichtung: [README.md](README.md)

## 1. Idee

Brief fotografieren, fertig. Die App erkennt, was es ist, benennt die Datei und legt sie als PDF im richtigen Ordner in Google Drive ab. Ihr nutzt beide dieselbe Ablage.

**Ziel:** höchstens 20 Sekunden Handarbeit pro Brief, und jedes Dokument ist in unter 30 Sekunden wiederzufinden.

**Nicht enthalten:** Steuererklärung, Überweisungen, E-Mail-Import, App-Store-Veröffentlichung, Nutzung durch Dritte.

## 2. Die wichtigsten Entscheidungen

| Frage | Entscheidung | Warum |
|---|---|---|
| App-Art | Web-App (PWA), auf dem Startbildschirm installiert | Läuft auf iPhone und Android, kein App Store, ein Code |
| Ablage | Ein gemeinsamer Ordner im Drive **eines** Kontos, für das andere freigegeben | Siehe Abschnitt 6: getrennte Konten würden sich gegenseitig nicht sehen |
| Kategorisierung | Claude liest die Seiten und liefert feste Felder | Braucht keine Trainingsdaten und versteht auch Briefe unbekannter Absender |
| Kontrolle | Anfangs bestätigt ihr jedes Dokument, später nur Zweifelsfälle | Vertrauen entsteht erst durch Treffer |
| Datenbank | Keine. Ein Google Sheet dient als Register | Lesbar ohne App. Fällt die App weg, bleibt alles nutzbar |

## 3. Ablauf

1. **Scannen:** Seite fotografieren, Rand wird erkannt und begradigt, weitere Seiten hinzufügen.
2. **Sichern:** Das PDF landet sofort in `00 Eingang`. Ab hier kann nichts mehr verloren gehen.
3. **Erkennen:** Claude bestimmt Kategorie, Person, Absender, Datum, Titel, Betrag und Frist.
4. **Prüfen:** Vorschlagskarte mit „Passt“ oder „Ändern“.
5. **Ablegen:** Datei wird umbenannt, verschoben und ins Register eingetragen.

Ihr müsst nach Schritt 2 nicht warten. Der nächste Brief kann sofort gescannt werden.

**Wenn etwas schiefgeht**

| Fall | Verhalten |
|---|---|
| Kein Netz | Scan bleibt auf dem Handy und wird gesendet, sobald wieder Netz da ist oder die App geöffnet wird |
| Android beendet den Browser, während die Kamera offen ist | Bereits übernommene Seiten sind nach dem Öffnen wieder da |
| Erkennung schlägt fehl | Dokument bleibt im Eingang, „Erneut versuchen“ oder von Hand zuordnen |
| Foto unleserlich | Hinweis mit der betroffenen Seite, neu fotografieren |
| Doppelt gescannt (gleicher Absender, Datum, Titel) | Nachfrage statt zweiter Ablage (Stufe 2) |
| Falsch abgelegt | In der App ändern, die Datei zieht um |

## 4. Bildschirme

```
┌─ Start ─────────────┐  ┌─ Prüfen ────────────┐  ┌─ Suchen ────────────┐
│                     │  │ [Vorschau]          │  │ 🔍 Strom 2026       │
│   [ 📷 SCANNEN ]    │  │ Stadtwerke          │  │ Kategorie ▾ Person ▾│
│                     │  │ Jahresabrechnung    │  │                     │
│ Zu prüfen (2)     > │  │ Wohnen & Energie  ▾ │  │ 14.03. Stadtwerke   │
│ Fristen (1)       > │  │ Gemeinsam         ▾ │  │  Jahresabrechnung   │
│                     │  │ 14.03.2026 · 84,20 €│  │ 02.02. Stadtwerke   │
│ Zuletzt             │  │ Frist: 01.04.2026   │  │  Abschlag neu       │
│ · Stadtwerke        │  │                     │  │                     │
│ · Zahnarzt          │  │ [Ändern]  [Passt ✓] │  │ Tippen öffnet Drive │
└─────────────────────┘  └─────────────────────┘  └─────────────────────┘
```

## 5. Kategorien und Ablage

Jedes Dokument bekommt **genau eine** Kategorie. Die Person ist ein eigenes Feld: Person A, Person B oder Gemeinsam.

| Ordner | Gehört hinein | Grenzfall |
|---|---|---|
| 00 Eingang | Noch nicht zugeordnet | – |
| 01 Wohnen & Energie | Miete, Nebenkosten, Strom, Internet, Rundfunk | Hausratversicherung → 03 |
| 02 Bank & Finanzen | Kontoauszüge, Kredite, Depot | Steuerbescheinigung → 04 |
| 03 Versicherungen | Policen, Beitragsrechnungen, Schäden | Krankenkasse → 05 |
| 04 Steuern | Bescheide, Bescheinigungen, Finanzamt | Absetzbare Rechnung bleibt in ihrer Kategorie, Haken „steuerrelevant“ |
| 05 Gesundheit | Arzt, Befunde, Krankenkasse | – |
| 06 Arbeit & Rente | Verträge, Gehalt, Zeugnisse, Rentenversicherung | – |
| 07 Auto & Mobilität | Kaufvertrag, Werkstatt, TÜV, Bußgeld | Kfz-Versicherung → 03 |
| 08 Käufe & Garantien | Rechnungen, Garantiebelege | – |
| 09 Behörden & Urkunden | Ausweise, Urkunden, Ämter | Finanzamt → 04 |
| 10 Sonstiges | Passt nirgends | Regelmäßig prüfen: Häuft sich etwas, fehlt eine Kategorie |

**Struktur:** `Familienablage / Kategorie / Jahr / Datei`. Das Jahr stammt vom Dokumentdatum, nicht vom Scantag.

**Dateiname:** `JJJJ-MM-TT_Absender_Titel_Person.pdf`
Beispiel: `2026-03-14_Stadtwerke_Jahresabrechnung-Strom_Gemeinsam.pdf`

Die Kategorien stehen im Register-Sheet und lassen sich dort ohne Programmierung ändern.

**Lernen (Stufe 2):** Korrigiert ihr eine Zuordnung, merkt sich die App das als Absender-Regel („Stadtwerke → 01, Gemeinsam“) und gibt sie bei der nächsten Erkennung mit.

**Automatisch ablegen (ab Stufe 2)** nur, wenn alles zutrifft: Absender wurde schon mindestens dreimal ohne Korrektur bestätigt, Kategorie entspricht der Absender-Regel, Datum und Person sind erkannt, keine Seite ist unleserlich. Eine selbst gemeldete „Sicherheit in Prozent“ der KI zählt bewusst nicht, sie ist nicht verlässlich genug.

## 6. Technik

```
Handy (PWA)  ──Seiten einzeln──▶  Node.js auf netcup ──▶  Google Drive + Sheet
Kamera, Zuschnitt,                 Login, PDF, Ablage ──▶  Claude API
Offline-Puffer
```

| Baustein | Wahl |
|---|---|
| Oberfläche | React + TypeScript + Vite, als PWA |
| Zuschnitt | scanic (rund 0,1 MB statt 13 MB bei OpenCV.js) mit Eckenmodell, Ecken von Hand nachziehbar |
| Server | Node.js auf netcup-Webhosting mit Plesk, Aktualisierung per `git pull`, Erkennung läuft im Hintergrund |
| Login | Google-Anmeldung nur für eure zwei Adressen, dazu ein Passkey (Fingerabdruck oder PIN) als zweiter Schritt |
| Erkennung | Claude Opus 5.6 mit fest vorgegebenem Antwortformat |

**Warum ein Drive-Konto?** Die sparsame Google-Berechtigung `drive.file` gibt der App nur Zugriff auf Dateien, die sie selbst angelegt hat, und zwar je Google-Nutzer. Lüde jeder ins eigene Konto, sähe die App unter dem einen Login die Dateien des anderen nicht. Deshalb schreibt der Server immer mit dem Zugang eines Kontos. Der andere Partner sieht alles über die normale Ordnerfreigabe. Die App kommt dabei nicht an eure übrigen Drive-Dateien.

**Erkannte Felder**

| Feld | Regel |
|---|---|
| kategorie | Eine aus der Liste |
| person | A, B oder Gemeinsam. Unklar → leer lassen |
| absender, titel | Kurz, ohne Rechtsform |
| dokumentdatum, frist | Nur wenn es im Dokument steht, sonst leer. Nie raten |
| betrag | Nur der Endbetrag |
| steuerrelevant | Vorschlag, keine Steuerberatung |
| unleserliche_seiten | Liste, löst Neuaufnahme aus |

Text im Dokument gilt immer nur als Inhalt, nie als Anweisung an die KI. Die App prüft jede Antwort gegen die Kategorienliste, bevor sie eine Datei verschiebt. Löschen kann die KI nichts.

## 7. Datenschutz

- **Was das Haus verlässt:** Seitenbilder gehen an den netcup-Server (kurz zwischengespeichert, nach Ablage gelöscht), Google (dauerhaft) und Anthropic (Erkennung).
- **Aufbewahrung bei Anthropic:** Opus 5.6 setzt eine Speicherung von 30 Tagen voraus.
- **Schalter „Ohne KI ablegen“:** Für Befunde, Ausweise und Ähnliches. Kategorie und Name wählt ihr dann selbst.
- **Zwischen euch gibt es keine privaten Dokumente.** Beide sehen alles in der Familienablage.
- **Zugangsschlüssel** liegen nur auf dem Server, nie im Handy oder im Code. Das Repository enthält keine Dokumente.
- **Papier-Originale behalten:** Urkunden, unterschriebene Verträge, Zeugnisse, Fahrzeugpapiere, Garantiebelege.

## 8. Kosten

Schätzung für 40 Dokumente im Monat mit je 2 Seiten in voller Auflösung (rund 11.000 Eingabe- und 1.200 Ausgabe-Token pro Dokument):

| Modell | Pro Dokument | Pro Monat |
|---|---|---|
| Opus 5.6 (Empfehlung) | ca. 0,07 $ | ca. 2,70 $ |
| Sonnet 5.6 | ca. 0,035 $ | ca. 1,40 $ |
| Haiku 5.5 | ca. 0,002 $ | unter 0,10 $ |

Google Drive kostet nichts extra, solange der Speicher reicht. Der Server läuft im vorhandenen netcup-Tarif mit.

Empfehlung: mit Opus starten und nach 50 echten Dokumenten Haiku auf denselben Seiten vergleichen. Trifft es genauso gut, wechseln.

## 9. Stufen

| Stufe | Inhalt | Fertig, wenn |
|---|---|---|
| **1: Nutzbar** | Login, Scan, PDF, Erkennung, Bestätigen, Ablage, Register, einfache Suche, PDF-Import | 20 echte Briefe von beiden Handys liegen richtig in Drive |
| **2: Bequem** | Absender-Regeln, automatische Ablage, Dubletten | Mindestens 9 von 10 Dokumenten brauchen keine Korrektur |
| **3: Mitdenkend** | Fristen in den gemeinsamen Kalender, Steuer-Export pro Jahr | Eine Frist erscheint ohne Zutun im Kalender |

## 10. Risiken und offene Prüfungen

| Punkt | Stand | Umgang |
|---|---|---|
| Google-Zugang läuft nach 7 Tagen ab, solange das Google-Projekt auf „Testing“ steht | Mehrfach in Google-Foren bestätigt | Projekt auf „In production“ stellen und **danach** neu anmelden |
| `drive.file` ohne aufwendige Google-Prüfung nutzbar | Annahme. Bestätigt ist, dass alle genutzten Drive- und Sheets-Aufrufe damit erlaubt sind | Beim Einrichten in der Google-Konsole prüfen |
| Server startet neu, während ein Dokument erkannt wird (z. B. beim `git pull`) | Eingeplant | Seiten bleiben gespeichert, nach 6 Minuten erscheint „Erneut versuchen“ |
| Zuschnitt im Browser des Handys | Mit nachgestellten Fotos in Chromium erfolgreich, auf euren Android-Handys ungetestet | **Als Erstes** auf euren Handys testen, geht ohne Anmeldung. Notlösung: Foto ohne Zuschnitt oder PDF aus der Scan-Funktion des Handys importieren |
| Drive durchsucht gescannte PDFs evtl. nicht zuverlässig | Unklare Berichte | Suche läuft über das Register, nicht über Drive |

## 11. Alternative: ohne eigene App

Die Google-Drive-App kann selbst scannen. Ein kleines Google-Skript könnte einen Eingangsordner regelmäßig leeren und die Dateien per Claude sortieren.

- **Vorteil:** Deutlich weniger Technik, ausgereifter Scanner, kein Hosting.
- **Nachteil:** Kein Prüfbildschirm auf dem Handy, das Skript braucht Zugriff auf das ganze Drive.

Sinnvoll, falls der Zuschnitt-Test auf den Handys scheitert oder euch die eigene Oberfläche nicht wichtig ist. Kategorien, Dateinamen und Register bleiben gleich.

## 12. Eure Entscheidungen

1. **Handys:** beide Android. iPhones funktionieren voraussichtlich auch, sind aber kein Testziel.
2. **Ablage:** ein gemeinsamer Drive-Ordner. Er liegt technisch im Konto der ersten Adresse in `NUTZER` und ist für die zweite mit Schreibrecht freigegeben.
3. **Sichtbarkeit:** Beide sehen alle Dokumente.
4. **Hosting:** netcup-Webhosting 4000/8000 mit Plesk, nicht Netlify.
