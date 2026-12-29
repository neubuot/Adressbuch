# Adressbuch

[![Doichain Seal](https://doi-api.sendlabs.de/seal/github/neubuot/Adressbuch/seal.svg)](https://doi-api.sendlabs.de/seal/github/neubuot/Adressbuch)

Ein Adressbuch, das sich selbst aktuell hält – ohne Konto. Dein Adressbuch liegt nur auf deinen eigenen Geräten.

Jeder pflegt nur seine **eigene Karte** und legt für jeden Kontakt einzeln fest, was dieser
davon sehen darf. Ändert jemand seine Nummer oder Adresse, steht sie bei allen verbundenen
Kontakten automatisch richtig. Die Daten gehen direkt von Gerät zu Gerät.

- [Bedienungsanleitung (ausführlich)](docs/Bedienungsanleitung.md)
- [Anleitung für Nutzer (Kurzfassung)](#anleitung-für-nutzer)
- [Was die App kann](#was-die-app-kann)
- [Betrieb: was man braucht, um die App bereitzustellen](#betrieb)
- [Entwicklung](#entwicklung)
- [Datenmodell](#datenmodell)
- [Sicherheit und Grenzen](#sicherheit-und-grenzen)

---

## Anleitung für Nutzer

Die ausführliche Fassung mit allen Funktionen steht in der
[Bedienungsanleitung](docs/Bedienungsanleitung.md).

Diese Anleitung setzt voraus, dass jemand die App für dich bereitgestellt hat und du die
Adresse kennst (z. B. `https://adressbuch.example.org`). Du brauchst nur einen aktuellen
Browser auf Handy, Tablet oder Computer.

### 1. Öffnen

1. Öffne die Adresse im Browser.
2. Trag deinen Namen ein, am besten auch gleich deine Handynummer, und tippe auf **Fertig**.

Mehr ist nicht nötig. Es gibt kein Konto und kein Passwort. Alles Weitere (E-Mail, Adresse,
Geburtstag …) kannst du später unter **Meine Karte** ergänzen.

### 2. Als App installieren (empfohlen)

Installiert liegt das Adressbuch wie jede andere App auf dem Startbildschirm und funktioniert
auch ohne Internet.

- **Android (Chrome):** Unter **Mehr** auf **Installieren** tippen. Alternativ im Browsermenü
  (⋮) „App installieren" wählen.
- **iPhone / iPad (Safari):** Unten auf **Teilen** tippen (Quadrat mit Pfeil nach oben), dann
  **Zum Home-Bildschirm** und **Hinzufügen**. Mach das, bevor du dein Adressbuch anlegst: Safari
  kann Daten löschen, wenn du die Seite eine Woche lang nicht nutzt, und die App auf dem
  Home-Bildschirm beginnt mit einem eigenen, leeren Adressbuch
  ([Umzug](docs/Bedienungsanleitung.md#iphone-adressbuch-auf-den-home-bildschirm-umziehen)).
- **Computer (Chrome, Edge):** Unter **Mehr** auf **Installieren** klicken oder das
  Installations-Symbol rechts in der Adresszeile verwenden.

### 3. Den ersten Kontakt verbinden

Ihr braucht beide die App und Internet. Am einfachsten sitzt ihr nebeneinander.

**Du lädst ein:**

1. **Kontakte → + → Andere Wege → Einladen und verbinden.**
2. Wähle, was die andere Person von dir sehen darf – z. B. **Nur Name und Telefon**,
   **Privat** oder **Beruflich** – und tippe auf **Weiter: Code zeigen**.
3. Die andere Person scannt den angezeigten Code mit ihrer Handykamera. Ist sie nicht in
   der Nähe, tippe auf **Link teilen** und schick ihr den Link. Er gilt sieben Tage für eine
   Person. Du kannst die App danach schließen.

**Du wurdest eingeladen:** Scanne den Code mit der Handykamera oder öffne den Link. Wähle,
was die andere Person von dir sehen darf, und tippe auf **Verbinden**. (Wer keinen Link hat:
**Kontakte → Code scannen**, dort den Code scannen, eintippen oder den Link einfügen.)

Mit QR-Code oder Link müsst ihr nicht gleichzeitig online sein. Nur der achtstellige Code zum
Vorlesen gilt nicht länger, als die Seite mit dem Code offen ist.

> **Gut zu wissen:** Änderungen gehen direkt von Gerät zu Gerät, wenn ihr beide die App
> geöffnet habt. Ist die andere Person gerade nicht da, steht beim Kontakt „Gerade
> offline". Die Änderung wartet dann verschlüsselt im **Postfach** und kommt an, sobald
> die andere Person die App öffnet (ab Version 0.6.0 auf beiden Seiten). Das Postfach lässt
> sich unter **Mehr → Weitere Funktionen** ausschalten.

### 4. Freigabe ändern oder widerrufen

Öffne den Kontakt. Unter **Was … von mir sieht** steht genau, was diese Person von dir sieht.
Mit **Freigabe ändern** passt du das an, mit **Freigabe widerrufen** nimmst du alles zurück.

Ehrlich gesagt: Was jemand bereits gesehen, abgeschrieben oder ins eigene Telefonbuch
übernommen hat, lässt sich nicht zurückholen. Ein Widerruf wirkt für die Zukunft.

**Freigabe auf Zeit:** Unter **Freigabe ändern** legst du bei **Wie lange?** fest, dass die
Freigabe nach einem Tag, einer Woche, einem Monat oder an einem bestimmten Datum endet, zum
Beispiel für Handwerker oder eine Reisegruppe. Danach sieht die Person nur noch deinen Namen
oder gar nichts mehr. Ihre App entfernt die Angaben nach Ablauf von selbst, auch wenn ihr
gerade nicht verbunden seid. Voraussetzung ist, dass auch sie die App ab Version 0.5.0 nutzt;
mit einer älteren Version verschwinden die Angaben erst beim nächsten Abgleich mit dir.

### Kontakte einander vorstellen

Du kennst zwei Personen, die sich noch nicht kennen? Öffne einen der beiden Kontakte, wähle
**Jemandem vorstellen** und dann die andere Person. Beide finden die Vorstellung unter
**Aktuelles** und können sie annehmen oder ablehnen. Stimmen beide zu, werden sie direkt
miteinander verbunden, ohne Code und ohne sich zu treffen.

- Weitergegeben wird nur der Name der jeweils anderen Person, so wie er bei dir steht.
- Was die beiden voneinander sehen, legt jeder beim Annehmen selbst fest.
- Lehnt jemand ab, erfährt das niemand. Eine unbeantwortete Vorstellung verfällt nach 30 Tagen.
- Du musst mit beiden je einmal gleichzeitig online sein, damit die Vorstellung ankommt.

### 5. Daten sichern

**Dein Adressbuch liegt nur auf deinen eigenen Geräten.** Nutzt du nur eines und geht es
verloren oder löschst du die Browserdaten, ist es weg. Deshalb:

1. **Mehr → Daten sichern und wiederherstellen.**
2. Ein Passwort wählen (mindestens 8 Zeichen), wiederholen, **Sicherung speichern**.
3. Die Datei an einem sicheren Ort aufbewahren (z. B. USB-Stick oder eigener Cloud-Speicher).

Die Datei ist mit deinem Passwort verschlüsselt. **Ohne das Passwort lässt sie sich nicht
öffnen, und niemand kann es zurücksetzen.**

**Wiederherstellen** (z. B. auf einem neuen Gerät): App öffnen, beim Einstieg
**Ich habe schon ein Adressbuch** und dann **Ich möchte eine Sicherung wiederherstellen**
wählen, Datei auswählen, Passwort eingeben. Deine Kontakte verbinden
sich danach von selbst wieder. Willst du dasselbe Adressbuch auf zwei Geräten zugleich
nutzen, kopple das zweite Gerät (siehe „Mehrere eigene Geräte").

### Wiederherstellung über Vertraute

Zusätzlich zur Sicherungsdatei kannst du Menschen, denen du vertraust, zu deiner Absicherung
machen: **Mehr → Weitere Funktionen → Wiederherstellung über Vertraute**. Du wählst zwei bis sieben verbundene
Kontakte und legst fest, wie viele davon helfen müssen (zum Beispiel 2 von 3).

- Dein Adressbuch wird verschlüsselt in einen Tresor gelegt. Der Schlüssel wird in Teile
  zerlegt. Jede und jeder Vertraute bewahrt einen Teil und eine Kopie des Tresors auf.
- Ein Teil allein öffnet nichts. So viele Vertraute, wie du festgelegt hast, könnten dein
  Adressbuch aber gemeinsam lesen. Wähle sie entsprechend aus.
- Der Tresor wird höchstens einmal am Tag erneuert, wenn du mit der Person verbunden bist.
  Wiederhergestellt wird der Stand, der zuletzt hinterlegt wurde.

**Gerät verloren?** Öffne die App auf dem neuen Gerät und wähle beim ersten Start
**Ich habe Vertraute festgelegt …**. Die App zeigt einen Code. Ruf deine Vertrauten an und
nenne ihn. Sie öffnen deinen Kontakt, wählen **Bei der Wiederherstellung helfen** und geben
den Code ein. Sind genug Teile da, stellst du dein Adressbuch mit einem Tipp wieder her.
Deine Kontakte verbinden sich danach von selbst wieder mit dir.

**Du bist Vertrauensperson?** Gib deinen Teil nur weiter, wenn du sicher bist, dass wirklich
die richtige Person danach fragt. Ruf an oder sprich persönlich.

### Meine Karte als Link

Für alle, die die App nicht nutzen: **Mehr → Meine Karte als Link**. Du wählst, was der Link
zeigt, und gibst ihn als Link oder QR-Code weiter (E-Mail-Signatur, Visitenkarte, Aushang).

- Wer den Link öffnet, sieht deine Angaben immer aktuell und kann sie mit einem Tipp ins
  Telefonbuch übernehmen. Eine Anmeldung oder die App braucht es dafür nicht.
- Wer die App nutzt, kann die Karte in sein Adressbuch übernehmen. Der Eintrag bleibt dann
  von selbst aktuell.
- Du kannst mehrere Links mit unterschiedlichen Angaben anlegen und jeden einzeln
  zurückziehen. Danach zeigt er nichts mehr.
- Jeder, der den Link hat, kann ihn lesen und weitergeben. Nimm nur auf, was du auch auf eine
  Visitenkarte drucken würdest.

**Karte zeigen** ist der schnelle Weg dazu: Code scannen lassen, die andere Person sieht die
Karte im Browser und kann ihre eigene mit **Meine Karte zurückschicken** gleich zurückgeben,
ohne App. Sie erscheint bei dir unter **Aktuelles** und wird mit **Übernehmen** ein Kontakt.

### Gemeinsame Listen

Für Klasse, Verein, Hausgemeinschaft oder Familie: **Mehr → Gemeinsame Listen**.

1. Liste anlegen, Namen vergeben und wählen, was die anderen von dir sehen.
2. Den Einladungslink an alle geben, die dazugehören.
3. Wer den Link öffnet, trägt sich selbst ein und wählt, was die anderen sehen. Wer die App
   noch nie benutzt hat, nennt vorher kurz seinen Namen.

Jeder hält seinen Eintrag über die eigene Karte aktuell und kann die Liste jederzeit
verlassen. Auf Wunsch erscheinen die Mitglieder auch in deinen Kontakten. Eine Liste fasst
höchstens 200 Mitglieder.

### Postanschriften einsammeln

Für Einladungen, Weihnachtspost oder den Vereinsbrief: **Mehr → Weitere Funktionen → Postanschriften einsammeln**
(oder in der Kontaktliste **Auswählen** und dann **Postanschriften einsammeln**).

1. Anlass benennen, zum Beispiel „Hochzeitseinladungen", und Kontakte auswählen.
2. Die Liste zeigt je Kontakt den Stand: Anschrift freigegeben, Anschrift vorhanden, Anfrage
   offen, für diesen Anlass bestätigt oder Anschrift fehlt.
3. **Um Anschrift bitten** legt für die Person einen persönlichen Link an. Du schickst ihn
   über **Link teilen** oder **Kopieren**. Auch bei vorhandener Anschrift kannst du gezielt
   **um Bestätigung bitten**.
4. Der Empfänger öffnet den Link auf dem Handy, ohne Installation und ohne Konto. Er sieht,
   wer fragt und wofür, und trägt seine Anschrift ein.
5. Die Antwort erscheint in der Liste, sobald du die App geöffnet hast. Von dort exportierst
   du die vollständigen, ausgewählten Anschriften als CSV oder druckst Etiketten.

Der Empfänger wählt selbst:

- **Einmalig für diesen Anlass teilen:** Die Anschrift bleibt beim Anlass. Bei ihm wird
  nichts angelegt, an deinem Kontakt ändert sich nichts.
- **Künftig automatisch aktuell halten:** Die Anschrift kommt auf seine eigene Karte. Ist er
  schon mit dir verbunden, wird sie dir dauerhaft freigegeben. Sonst erhältst du seinen Link
  (siehe „Meine Karte als Link"), der immer den aktuellen Stand zeigt. Spätere Anlässe
  verwenden dann die jeweils gültige Anschrift.

Ein Link gilt 7 bis 90 Tage, lässt sich widerrufen und enthält selbst keine Angaben.

### Adressetiketten drucken

Aus einem Anlass oder aus der Mehrfachauswahl der Kontaktliste: **Adressetiketten drucken**.

- Die Vorschau zeigt alle Etiketten. Einzelne Empfänger lassen sich abwählen. Bei wem Angaben
  fehlen, steht darunter, für ihn wird nichts gedruckt.
- Die Anschrift folgt der Schreibweise des Ziellandes. Das Land steht nur dabei, wenn die
  Post ins Ausland geht.
- Vorlagen für gängige A4-Bögen (70 × 36 mm, 63,5 × 38,1 mm, 99,1 × 38,1 mm) oder ein eigenes
  Format mit Breite, Höhe, Zeilen, Spalten, Rändern und Abständen in Millimetern.
- **Erstes freies Etikett** legt fest, wo auf dem ersten Bogen begonnen wird. So lässt sich
  ein angebrochener Bogen weiterverwenden. Weitere Bögen beginnen bei Position eins.
- Gedruckt wird über den Dialog des Browsers, dort geht auch „Als PDF speichern". Wichtig:
  Skalierung 100 %, Kopf- und Fußzeilen aus. Drucke zuerst auf ein normales Blatt und halte
  es gegen den Etikettenbogen.

### Mehrere eigene Geräte

Dasselbe Adressbuch auf Handy und Rechner:

1. Auf dem **neuen** Gerät die App öffnen und beim ersten Start **Ich nutze die App schon auf
   einem anderen Gerät …** wählen. Das Gerät zeigt einen Code.
2. Auf dem **bisherigen** Gerät **Mehr → Meine Geräte** öffnen, den Code eingeben und
   **Verbinden** wählen.
3. Beide Geräte zeigen eine sechsstellige **Prüfzahl**. Stimmen die Zahlen überein, auf dem
   bisherigen Gerät bestätigen. Stimmen sie nicht überein: abbrechen.
4. Das neue Gerät übernimmt Adressbuch und Schlüssel und startet neu.

Danach gleichen sich die Geräte von selbst ab, sobald die App auf beiden geöffnet ist. Deine
Kontakte müssen nichts tun.

- Der Abgleich läuft direkt von Gerät zu Gerät. Auf dem Server liegt dafür nichts. Ist ein
  Gerät aus, holt es beim nächsten gemeinsamen Öffnen alles nach.
- Alle deine Geräte haben denselben Schlüssel. Ein einzelnes Gerät lässt sich deshalb nicht
  aussperren.
- Was du für andere als Vertrauensperson aufbewahrst, liegt je Gerät. Ein neu gekoppeltes
  Gerät erhält seinen Teil, sobald es mit der betreffenden Person verbunden ist.

### Vorhandene Kontakte übernehmen

Unter **Mehr → Vorhandene Kontakte übernehmen** kannst du Kontakte aus dem Telefonbuch
(vCard-Datei, `.vcf`) oder einer Tabelle (`.csv`) einlesen. Sie erscheinen als „Nicht
verbunden". Wenn du jemanden davon später einlädst, wird aus dem Eintrag eine echte
Verbindung; deine Notizen und Tags bleiben erhalten.

Auf Android-Handys mit Chrome geht es auch ohne Datei: **Aus dem Telefonbuch wählen**
öffnet die Kontakte des Geräts, übernommen wird nur, was du dort ankreuzt. Firma und
Geburtstag liefert das Telefonbuch auf diesem Weg nicht. Auf dem iPhone und am Computer
bietet der Browser diese Auswahl nicht an; dort bleibt die Datei.

Hat der Betreiber es eingerichtet, gibt es außerdem **Aus Google Kontakte holen**: Du meldest
dich in einem eigenen Fenster bei Google an und erlaubst das Lesen deiner Kontakte. Dein
Browser holt sie direkt bei Google; der Zugang wird nicht gespeichert. Genauso funktioniert
**Aus Microsoft-Konto holen** für Outlook und Microsoft 365.

**LinkedIn** gibt die eigenen Kontakte nur als Datei heraus: Unter „Einstellungen & Datenschutz"
im Bereich „Datenschutz" den Punkt „Kopie Ihrer Daten anfordern" öffnen und „Kontakte"
ankreuzen. Das Archiv (.zip), das LinkedIn dir schickt, wählst du unverändert als Datei aus
oder ziehst es auf die Seite; die Tabelle `Connections.csv` allein geht ebenfalls.
E-Mail-Adressen stehen nur bei Kontakten drin, die das bei LinkedIn erlauben, Telefonnummern
fehlen.

Ist das Adressbuch auf einem Android-Gerät als App installiert, erscheint es außerdem beim
**Teilen** einer Kontaktdatei in der Auswahl, zum Beispiel in der App „Kontakte". Die Datei
bleibt dabei auf dem Gerät.

Vor dem Übernehmen zeigt die App, was schon vorhanden ist. Liest du dieselbe Datei noch
einmal ein, werden die Einträge aktualisiert und nicht verdoppelt. Gehört ein Eintrag sicher
zu einem vorhandenen Kontakt (gleiche E-Mail-Adresse oder Telefonnummer), werden die Angaben
dort ergänzt. Unsichere Treffer (gleicher Name und Ort) führst du nur mit einem Haken
zusammen. Weichen Angaben voneinander ab, legst du fest, ob die Datei oder der bisherige
Stand gilt. Was du selbst von Hand geändert hast, bleibt in jedem Fall.

Unter **Mehr → Weitere Funktionen → Doppelte Einträge** findest du Paare, die vermutlich dieselbe Person sind. Du
führst sie zusammen oder bestätigst, dass es verschiedene Personen sind. Beim Zusammenführen
geht nichts verloren; beim Kontakt steht **Wieder trennen**. Unter **Mehr → Weitere Funktionen → Übernommene
Kontakte** siehst du, woher deine Kontakte stammen, legst fest, welche Quelle bei Abweichungen
gilt, und kannst einen Import als Ganzes zurücknehmen.

### Ein Kontakt lässt sich nicht verbinden

Unter **Mehr → Weitere Funktionen → Verbindung prüfen** siehst du, ob das Netz, in dem du gerade bist, direkte
Verbindungen zulässt. Im Mobilfunk und in Firmennetzen ist das oft nicht der Fall. Die Prüfung
dauert einige Sekunden, baut keine Verbindung zu einem Kontakt auf und zeigt keine Adressen.
Meldet sie ein schwieriges oder gesperrtes Netz, hilft ein anderes Netz (zum Beispiel das WLAN
zu Hause) oder ein vom Betreiber eingerichteter Umweg (TURN-Server, siehe `VITE_ICE_SERVERS`).

### Welche Version habe ich?

Unter **Mehr → Über diese App** stehen die Version, der Stand und das Datum, z. B.
`0.3.0 (4e89f7c, 26.11.2026)`. Nenne diese Angabe, wenn du einen Fehler meldest.

---

## Was die App kann

| Funktion | Beschreibung |
| --- | --- |
| **Was sieht dieser Kontakt von mir?** | Bei jedem Kontakt eine Vorschau der eigenen Karte aus dessen Sicht |
| **Änderungsübersicht** | „Anna hat die Mobilnummer geändert" – mit altem und neuem Wert, unter **Aktuelles** |
| **Suche** | Über alle Kontakte und alle Felder (auch Notizen und Telefonnummern in jeder Schreibweise), mit Filter nach Tags |
| **Direkte Aktionen** | Anrufen, WhatsApp, SMS, mailen, Adresse in der Karten-App öffnen, ins Telefonbuch übernehmen (vCard) |
| **Import** | vCard und CSV als nicht verbundene Einträge, später per Einladung umwandelbar |
| **Geburtstage, lange nicht gesprochen** | Dezente Übersicht unter **Aktuelles** |
| **Widerruf** | Freigabe jederzeit zurücknehmen, mit klarer Aussage, was das bewirkt |
| **Vorlagen für die Freigabe** | „Nur Name und Telefon", „Privat", „Beruflich", „Alles" oder eigene Auswahl |
| **Private Notizen** | Notizen, „zuletzt gesprochen", Herkunft der Daten, Einwilligung – gehen nie an Kontakte |
| **Tags** | Kontakte ordnen und filtern |
| **Export** | CSV, vCard oder JSON; Reihenfolge wählbar, Auswahl nach Tags |
| **Sicherung** | Verschlüsselt, mit Wiederherstellung auf einem anderen Gerät |
| **Eigenes Bild** | Foto auf der Karte, auf dem Gerät zugeschnitten und verkleinert, je Kontakt, Link und Liste einzeln freigegeben |
| **Karte als Link** | Kontaktdaten als Link oder QR-Code, lesbar ohne die App, immer aktuell, einzeln zurückziehbar |
| **Karten tauschen** | Code zeigen, die andere Person schickt ihre Karte ohne App zurück und kann daraus ein eigenes Adressbuch machen |
| **Gratulieren, Bescheid sagen** | Fertige Nachricht zum Geburtstag oder nach einer neuen Nummer, gesendet per WhatsApp, SMS oder E-Mail |
| **Gemeinsame Listen** | Klasse, Verein, Hausgemeinschaft: Alle tragen sich selbst ein, niemand pflegt eine Tabelle |
| **Postanschriften einsammeln** | Anlass anlegen, Kontakte über persönliche Links um ihre Anschrift bitten, Stand je Kontakt, CSV-Export |
| **Handschlag** | Mit einem Kontakt festhalten, was ausgemacht ist. Beide bestätigen denselben Text, der Nachweis steht in der Doichain, der Beleg lässt sich ohne die App prüfen |
| **Sicherer Chat** | Unter vier Augen schreiben, ausschließlich direkt von Gerät zu Gerät, ohne Server und ohne Kopie in Sicherung oder Tresor, mit Sicherheitszahl |
| **Adressetiketten** | Druckvorschau, A4-Vorlagen und eigenes Format in Millimetern, Startposition für angebrochene Bögen |
| **Mehrere eigene Geräte** | Dasselbe Adressbuch auf Handy und Rechner, Abgleich direkt von Gerät zu Gerät |
| **App** | Installierbar, offline nutzbar, helles und dunkles Farbschema |

---

## Betrieb

Nutzer müssen nichts einrichten. Wer die App **bereitstellt**, braucht Folgendes.

### Was nötig ist

1. **Eine Adresse mit HTTPS.** Ohne HTTPS funktionieren Installation, Kamera und
   Verschlüsselung im Browser nicht (Ausnahme: `localhost` zum Ausprobieren).
2. **Der Vermittlungsdienst** aus dem Ordner `signaling-server` (Node.js ≥ 18). Er bringt
   zwei Geräte zusammen, damit sie eine direkte Verbindung aufbauen können. Derselbe Dienst
   liefert auch die fertige App aus – **ein einziger Dienst genügt.**
3. **Empfohlen: ein TURN-Server** (z. B. [coturn](https://github.com/coturn/coturn)). Aus
   manchen Netzen (Mobilfunk, Firmen- und Gäste-WLAN) kommt ohne ihn keine direkte Verbindung
   zustande. Ohne eigene Angabe wird nur der öffentliche STUN-Server von Google verwendet.

### Bereitstellen

```bash
npm install
(cd signaling-server && npm install)

npm run build          # baut die App nach dist/
PORT=8080 npm start    # liefert dist/ aus und vermittelt unter /signal
```

Davor gehört ein Reverse-Proxy mit HTTPS (Caddy, nginx, Traefik …), der alle Anfragen
einschließlich WebSocket an diesen Port weiterleitet. Beispiel für Caddy:

```
adressbuch.example.org {
    reverse_proxy localhost:8080
}
```

Die App erwartet den Vermittlungsdienst unter derselben Adresse wie sich selbst (Pfad
`/signal`). Es ist also nichts weiter einzustellen.

### Impressum und Datenschutz

Die Angaben des Anbieters stehen in `src/operator.ts`. Betreibst du die App selbst, trage dort vor
dem Bauen deine eigenen ein. Der Datenschutzhinweis in `src/views/PrivacyView.tsx` beschreibt den Betrieb
unter adr.sendlabs.de (Hoster, Protokolle, Fristen). Ersetze ihn durch deinen eigenen. Schaltest du den
Import aus Google oder Microsoft frei, ergänze ihn vorher.

### Einstellungen (alle freiwillig)

Werden beim Bauen fest in die App übernommen. Vorlage: [.env.example](.env.example).

| Variable | Bedeutung |
| --- | --- |
| `VITE_SIGNALING_URL` | Adresse des Vermittlungsdienstes, falls er getrennt von der App läuft, z. B. `wss://signal.example.org/signal` |
| `VITE_ICE_SERVERS` | STUN/TURN-Server als JSON-Liste, z. B. mit eigenem TURN-Server |
| `VITE_GOOGLE_CLIENT_ID` | Kennung für „Aus Google Kontakte holen", siehe unten. Ohne Angabe fehlt diese Quelle. |
| `VITE_MICROSOFT_CLIENT_ID` | Kennung für „Aus Microsoft-Konto holen", siehe unten. Ohne Angabe fehlt diese Quelle. |
| `VITE_MICROSOFT_TENANT` | Welche Microsoft-Konten sich anmelden dürfen: `common` (Standard, private und geschäftliche), `consumers`, `organizations` oder die Kennung einer Organisation. |
| `PORT` (Dienst) | Port des Vermittlungsdienstes, Standard `8080` |
| `HOST` (Dienst) | Adresse, auf der der Dienst lauscht. Ohne Angabe alle Adressen. Hinter einem Reverse-Proxy `127.0.0.1` setzen. |
| `SOURCEMAP` (Build) | `1` erzeugt Source-Maps. Ohne Angabe werden keine gebaut. |
| `STATIC_DIR` (Dienst) | Ordner der gebauten App, Standard `../dist`; `off` schaltet die Auslieferung ab |
| `BOX_DIR` (Dienst) | Ordner für die Fächer des Postfachs. Ohne Angabe liegen sie nur im Arbeitsspeicher und gehen beim Neustart verloren; `off` schaltet das Postfach ab |
| `BOX_RATE` (Dienst) | Anfragen an das Postfach je Netzadresse und Minute (Standard 120) |
| `BOX_SLOTS`, `BOX_MB` (Dienst) | Höchstzahl der Fächer und ihr Gesamtumfang in Megabyte. Ist die Grenze erreicht, nimmt der Dienst keine neuen Fächer an, vorhandene lassen sich weiter erneuern. |
| `ANCHOR_DIR` (Dienst) | Ordner für die Prüfsummen der Handschläge, siehe unten. Ohne Angabe liegen sie nur im Arbeitsspeicher und es wird nichts verankert. `off` schaltet die Sammelstelle ab |
| `ANCHOR_API_KEY` (Dienst) | Schlüssel der Stufe `poe` für die Doichain-API. Ohne ihn werden Prüfsummen nur gesammelt |
| `ANCHOR_API_URL`, `ANCHOR_HOUR` (Dienst) | Adresse der Doichain-API (Standard `https://doi-api.sendlabs.de`) und Stunde des täglichen Nachweises in UTC (Standard 2) |
| `VITE_CHAIN_URL` | Schnittstelle, über die die Prüfseite Belege gegen die Doichain prüft (Standard `https://verifile.it/api`) |
| `VITE_PUBLIC_URL` | Öffentliche Adresse der App für das Vorschaubild, das Messenger bei einem geteilten Link zeigen |
| `VITE_BOX_URL` | Adresse des Postfachs, falls es nicht neben dem Vermittlungsdienst unter `/box` liegt |

`GET /healthz` antwortet mit `ok` und eignet sich für die Überwachung.

### Google Kontakte freischalten (freiwillig)

1. In der [Google Cloud Console](https://console.cloud.google.com/) ein Projekt anlegen und die
   **People API** einschalten.
2. Den Zustimmungsbildschirm einrichten; als Zugriff genügt
   `https://www.googleapis.com/auth/contacts.readonly`.
3. Unter „Anmeldedaten" eine OAuth-Client-ID vom Typ **Webanwendung** anlegen. Als autorisierte
   JavaScript-Quelle die Adresse der App eintragen (z. B. `https://adressbuch.example.org`), als
   autorisierte Weiterleitungs-URI dieselbe Adresse mit `/oauth.html`.
4. Die Client-ID als `VITE_GOOGLE_CLIENT_ID` in `.env` eintragen und neu bauen. Sie ist
   öffentlich und kein Geheimnis; ein Client-Schlüssel wird nicht gebraucht.

Im Testbetrieb lässt Google nur die Konten zu, die im Zustimmungsbildschirm als Testnutzer
eingetragen sind. Für alle anderen verlangt Google eine Prüfung der App. Die Kontakte gehen
direkt von Google an den Browser; der Vermittlungsdienst ist nicht beteiligt.

### Microsoft-Kontakte freischalten (freiwillig)

1. Im [Microsoft Entra Admin Center](https://entra.microsoft.com/) unter „App-Registrierungen"
   eine neue Registrierung anlegen. Bei den unterstützten Kontotypen „Konten in einem
   beliebigen Organisationsverzeichnis und persönliche Microsoft-Konten" wählen, wenn sich
   private und geschäftliche Konten anmelden sollen.
2. Unter „Authentifizierung" die Plattform **Single-Page-Anwendung** hinzufügen und als
   Umleitungs-URI die Adresse der App mit `/oauth.html` eintragen
   (z. B. `https://adressbuch.example.org/oauth.html`). Die Plattform „Web" funktioniert
   nicht, weil der Browser den Zugang dann nicht selbst abholen darf.
3. Unter „API-Berechtigungen" die delegierte Berechtigung **Contacts.Read** von Microsoft
   Graph hinzufügen.
4. Die „Anwendungs-ID (Client)" als `VITE_MICROSOFT_CLIENT_ID` in `.env` eintragen und neu
   bauen. Sie ist öffentlich und kein Geheimnis; ein geheimer Clientschlüssel wird nicht
   gebraucht.

Gelesen werden die Kontakte aus dem Standardordner des Kontos. In manchen Organisationen muss
ein Administrator der App erst zustimmen. Die Kontakte gehen direkt von Microsoft an den
Browser; der Vermittlungsdienst ist nicht beteiligt.

### Teilen aus anderen Apps (Android)

Das Manifest meldet das Adressbuch als Ziel für geteilte Kontaktdateien an (`share_target`).
Der Service Worker nimmt die Datei unter `./share` entgegen, legt sie kurz im Zwischenspeicher
des Browsers ab und öffnet „Kontakte übernehmen". Das funktioniert nur in der installierten
App und nur in Browsern, die das unterstützen (Chrome und verwandte auf Android). Nach einem
Update kann es einen Tag dauern, bis Android das geänderte Manifest übernimmt.

### Nachweise für Handschläge einschalten (freiwillig)

Haben zwei Kontakte einen Handschlag bestätigt, reichen ihre Geräte dessen Prüfsumme unter
`/anchor` ein. Einmal am Tag verankert der Dienst eine gemeinsame Prüfsumme in der Doichain,
also höchstens ein Eintrag je Tag, egal wie viele Handschläge es waren. Ohne neue Handschläge
entsteht kein Eintrag. Format und Prüfung beschreibt [docs/Handschlag.md](docs/Handschlag.md).

Dafür braucht der Dienst:

1. einen eigenen Schlüssel der Stufe `poe` für die Doichain-API in `ANCHOR_API_KEY`. Er gehört
   in eine Umgebungsdatei, die nur der Dienst lesen darf, nie in dieses Repository.
2. einen beschreibbaren Ordner in `ANCHOR_DIR`, getrennt von `BOX_DIR` und in der Datensicherung.
   Dort liegen die Rechenwege, bis die Geräte sie abgeholt haben.
3. eine ausgehende Verbindung zur Doichain-API. Sperrt die systemd-Einheit das Netz
   (`IPAddressDeny=any`), muss `IPAddressAllow` die Adresse der API und den Namensdienst nennen.

Solange etwas davon fehlt, funktioniert der Handschlag samt Unterschriften trotzdem. Die App
sagt dann, dass der Nachweis bei diesem Dienst noch nicht eingeschaltet ist.

### Was der Vermittlungsdienst sieht – und was nicht

- **Sieht:** zufällige Sitzungskennungen, Raumcodes, technische Verbindungsdaten (darunter
  IP-Adressen) für den Aufbau der direkten Verbindung.
- **Sieht nicht:** Namen, Karten, Freigaben, Notizen. Kontaktdaten laufen ausschließlich über
  die direkte, verschlüsselte Verbindung zwischen den Geräten.
- **Speichert:** die verschlüsselten Fächer des Postfachs, die er nicht lesen kann, und die
  Prüfsummen bestätigter Handschläge.

Hinweis: Mit dem voreingestellten öffentlichen STUN-Server erfährt dessen Betreiber (Google)
die IP-Adresse der Geräte. Wer das vermeiden will, trägt eigene Server ein. Mit nur einem Server
kann **Verbindung prüfen** nicht vergleichen, ob das Netz jeder Gegenstelle dieselbe Adresse
zeigt, und meldet deshalb höchstens „vermutlich geeignet“.

---

## Entwicklung

```bash
npm install
(cd signaling-server && npm install)

npm run signal   # Vermittlungsdienst auf Port 8080 (ohne Auslieferung der App)
npm run dev      # App auf http://localhost:5173 (leitet /signal an Port 8080 weiter)
```

Zum Ausprobieren mit zwei „Personen" zwei verschiedene Browserprofile oder ein normales und
ein privates Fenster verwenden; jedes hat sein eigenes Adressbuch.

### Prüfen

```bash
npx tsc --noEmit     # Typprüfung
npm test             # Unit-Tests (Vitest)
npm run build        # Produktions-Build
npm run test:e2e     # End-to-End-Tests mit zwei Browser-Instanzen (Playwright)
```

Die End-to-End-Tests bauen die App und starten den Vermittlungsdienst selbst. Einmalig ist
`npx playwright install chromium` nötig.

### Aufbau

```
src/
  styles/tokens.css     Design-Tokens: Farben, Schrift, Abstände (einzige Quelle)
  styles/app.css        Gestaltung aller Ansichten
  views/                Ansichten (Kontakte, Kontakt, Freigabe, Verbinden, …)
  ui/                   Wiederverwendbare Bausteine (Formular, Freigabe-Auswahl, Dialog …)
  model/                Felder, Kontakt-Logik, Suche, Änderungstexte, Aktionen
  io/                   vCard, CSV, Export, verschlüsselte Sicherung
  store/                Automerge-Speicher, Migration, IndexedDB
  chat/                 Chat: Übertragung, eigene Ablage, Sicherheitszahl
  handshake/            Handschlag: Format, Speicher, Austausch, Prüfung
  p2p/                  Vermittlung, direkte Verbindung, Abgleich
  router.ts             Navigation über die Adresse (#/…)
  pwa.ts                Installation und Offline-Betrieb
public/                 Manifest, Icons, Service Worker
signaling-server/       Vermittlungsdienst (liefert auch die App aus)
tests/e2e/              End-to-End-Tests
```

### Gestaltung

Leitlinie: warmes Papier, darauf ruhige Flächen mit weichen Ecken. Orange gehört der wichtigsten
Aktion einer Ansicht. Farbe bringen sonst nur die Menschen mit: Jeder Name hat seinen festen
Farbton, auf dem Kürzel und auf der Visitenkarte. Alle Werte stehen in `src/styles/tokens.css`. Komponenten verwenden Klassen aus
`app.css` statt eigener Stilangaben.

In der Oberfläche kommen keine Fachbegriffe vor (kein „Peer", „Sync", „Policy" …). Ein Test
prüft das.

---

## Datenmodell

Schemaversion **2.1.0** (`src/types/index.ts`). Felder und ihre Beschriftungen stehen in
`src/model/fields.ts`; die Spalte „Export" ist der Name in CSV- und JSON-Exporten.

### Eigene Karte (pro Kontakt freigebbar)

| Gruppe | Feld (intern) | Export |
| --- | --- | --- |
| Identifikation | `id` (UUID) | `person_id` (wird nicht übertragen) |
| | `salutation`, `titlePrefix`, `titleSuffix` | `anrede`, `titel_vorne`, `titel_hinten` |
| | `firstName`, `lastName` (immer getrennt) | `vorname`, `nachname` |
| | `nickname` | `spitzname` |
| Organisation | `organization`, `position`, `department`, `organizationId` | `organisation`, `position`, `abteilung`, `organisation_id` |
| Kommunikation | `emailWork`, `emailPrivate` | `email_geschäftlich`, `email_priv` |
| | `phoneWork`, `phoneMobile`, `fax` | `telefon_geschäftlich`, `telefon_mobil`, `fax` |
| | `website`, `linkedin`, `xing`, `github` | `webseite`, `linkedin`, `xing`, `github` |
| Adresse | `street`, `houseNumber`, `postalCode`, `city`, `state`, `country` (ISO 3166, z. B. `DE`) | `strasse`, `hausnummer`, `plz`, `ort`, `bundesland`, `land` |
| Sonstiges | `birthday`, `birthplace`, `language`, `timezone` | `geburtsdatum`, `geburtsort`, `sprache`, `zeitzone` |

### Private Angaben zu einem Kontakt (werden nie übertragen)

| Feld (intern) | Export |
| --- | --- |
| `notes` | `notizen` |
| `firstContactAt`, `lastContactAt` | `erstkontakt_am`, `letzter_kontakt_am` |
| `source`, `dataOrigin` | `quelle`, `datenherkunft` |
| `gdprConsentAt` | `einwilligung_dsgvo_am` |

### Importquellen und Datensätze (bleiben auf dem Gerät)

Jede Importquelle (`AppState.sources`) legt ihren Stand unverändert als Datensatz am Kontakt
ab (`Connection.records`, Schlüssel `Quelle::Kennung`). Die angezeigte Karte eines nicht
verbundenen Kontakts wird daraus berechnet (`src/model/merge.ts`):

1. eigene Eingabe von Hand (Quelle `manual`, enthält nur die abweichenden Felder)
2. Importquellen nach `rank`, kleiner gewinnt; ein leerer Wert überschreibt nichts

Bei verbundenen Kontakten gilt immer die Karte der Person selbst. Importierte Datensätze
bleiben beim Verbinden erhalten. Der Abgleich beim Import steht in `src/model/dedupe.ts`.
Weitere E-Mail-Adressen und Telefonnummern einer Quelle, die nicht in die Karte passen,
liegen in `extra` und zählen beim Abgleich mit.

Zusammengeführte Einträge merkt sich der Kontakt in `merged` (frühere Kennung, Datensätze,
Notizen, Tags), damit sich das wieder trennen lässt. Paare, die als verschiedene Personen
bestätigt sind, stehen in `AppState.notDuplicates`.

### Migration und unterschiedliche Versionen

- Beim Start wird ein älterer Stand automatisch umgestellt (`src/store/migrate.ts`):
  `email` → `emailPrivate`, `phone` → `phoneMobile`, die Hausnummer wird von der Straße
  getrennt, Freigaben und empfangene Karten werden entsprechend umbenannt. Nichts wird gelöscht.
- Von 2.0 auf 2.1 bekommen früher importierte Einträge einen Datensatz der Quelle „Frühere
  Importe". Die angezeigten Karten ändern sich dabei nicht. Der Austausch zwischen Geräten
  ist nicht betroffen, 2.0 und 2.1 vertragen sich.
- Stammt der gespeicherte Stand von einer **neueren** App-Version oder ist er nicht lesbar,
  verändert die App nichts und zeigt einen Hinweis.
- Zwei Geräte mit unterschiedlicher Schema-Hauptversion tauschen **keine Kartendaten** aus.
  Der Kontakt zeigt „App-Version passt nicht", bis beide aktualisiert sind.

### Abgleich zwischen zwei Geräten

1. `HELLO` – Schlüssel, Schemaversion, Einmalwert
2. `AUTH` – Signatur über beide Einmalwerte, beide Schlüssel und die Kennzeichen der
   verschlüsselten Leitung (Identitätsnachweis). Eine weitergereichte Signatur passt dadurch nur
   zu der Leitung, für die sie ausgestellt wurde. Seit 0.10.0: Mit älteren Fassungen läuft der
   Abgleich nur über das Postfach, bis beide Seiten aktuell sind.
3. `STATE_HASH` – „diesen Stand habe ich von dir"
4. `PATCH` – nur bei Abweichung: die freigegebenen Felder
5. `ACK` – Bestätigung

Übertragen werden ausschließlich die für diesen Kontakt freigegebenen, ausgefüllten Felder.
Ist die Freigabe befristet, nennt `PATCH` zusätzlich das Ende (`until`) und die Felder, die
danach bleiben (`keep`). Beide Seiten setzen die Frist selbst um. `PATCH` nennt außerdem einen
Zeitstempel (`at`): die jüngste Änderung an Karte oder Freigabe. Ein Stand, der älter ist als
der schon vorhandene, wird nicht übernommen. Das zählt, wenn zwei Geräte derselben Person
unterschiedlich weit sind.

Über eine bestehende Verbindung laufen außerdem Vorstellungen: `INTRO` nennt Namen und
öffentlichen Schlüssel einer dritten Person, `INTRO_ACK` bestätigt den Empfang. Haben beide
Vorgestellten zugestimmt, treffen sie sich in dem Raum, der sich aus ihren beiden Kennungen
ergibt, und weisen sich wie üblich per Signatur aus.

Für die Wiederherstellung über Vertraute fragt `VAULT_CHECK` nach dem aufbewahrten Stand
(`VAULT_STATE`), `VAULT_PUT` überträgt den Tresor in Stücken samt einem Teil des Schlüssels
(`VAULT_ACK`), `VAULT_DROP` bittet um Löschung (`VAULT_DROPPED`). Bei einer Wiederherstellung
verbinden sich das neue Gerät und ein Vertrauter über einen Code. Dabei entsteht kein
Kontakt, es wird nur der Teil übergeben (`RECOVER_PUT`, `RECOVER_ACK`).

**Eigene Geräte** haben denselben Schlüssel. Weist sich die Gegenseite mit dem eigenen
Schlüssel aus, ist sie kein Kontakt, sondern ein anderes eigenes Gerät. `OWN_STATE` nennt die
Kennung der eigenen Karte und die Schemaversion. Stimmen beide überein, gleichen die Geräte
das ganze Adressbuch ab (`OWN_SYNC`, das Abgleichsprotokoll von Automerge, in Stücken). Die
Geräte finden sich in einem Raum, der sich aus dem privaten Schlüssel ergibt.

**Koppeln** läuft über einen Code und eine eigene Verbindung: `PAIR_COMMIT` (das vorhandene
Gerät legt sich auf einen Einmalschlüssel fest), `PAIR_KEY` (Einmalschlüssel des neuen
Geräts), `PAIR_REVEAL` (Einmalschlüssel des vorhandenen Geräts). Beide zeigen eine Prüfzahl
aus beiden Schlüsseln. Erst nach der Bestätigung folgt `PAIR_DATA` mit Schlüssel und
Adressbuch, verschlüsselt mit einem Schlüssel aus beiden Einmalschlüsseln, und `PAIR_DONE`.

**Handschläge** laufen über `HANDSHAKE` (Vorschlag, Zusage, Ablehnung, Rückzug, Bestätigung)
und `HANDSHAKE_PHOTO`. Einzelheiten in [docs/Handschlag.md](docs/Handschlag.md).

**Chat** läuft nur über eine bestehende, ausgewiesene Verbindung: `CHAT_HI` (diese App kann
chatten), `CHAT_MSG`, `CHAT_ACK` (die Nachricht ist gespeichert) und `CHAT_TYPING`. Unbestätigtes
wird nach einem Abbruch wiederholt, Doppeltes erkennt der Empfänger an der Kennung.

Wer gerade verbunden ist, steht nicht im Adressbuch. Das weiß nur das einzelne Gerät.

---

## Sicherheit und Grenzen

- Die direkte Verbindung zwischen zwei Geräten ist verschlüsselt (WebRTC/DTLS).
- Jedes Gerät hat ein Schlüsselpaar; beim Verbinden weist jede Seite per Signatur nach, dass
  ihr der genannte Schlüssel gehört. Neue Kontakte entstehen nur über eine offene Einladung.
  Der Einladungslink nennt die Kurzform des Schlüssels, der einlädt. Niemand sonst kann sich mit
  dem Link als einladende Person ausgeben. Beim Annehmen über den Link weist das Gerät nach, dass
  es ihn kennt. Der Dienst allein kann sich so nicht dazwischenstellen.
  Ausnahme ist eine Vorstellung durch einen gemeinsamen Kontakt, der beide zugestimmt haben.
  Wie verlässlich der dabei genannte Name ist, hängt vom Vertrauen in den Vorstellenden ab.
- Empfangene Daten werden auf bekannte Textfelder begrenzt.
- **Wiederherstellung über Vertraute:** Der Schlüssel des Tresors wird nach Shamir geteilt,
  der Tresor ist mit AES-256-GCM verschlüsselt. Die festgelegte Zahl an Vertrauten kann ihn
  gemeinsam öffnen, auch ohne dein Zutun. Wer sich gegenüber genügend Vertrauten erfolgreich
  als du ausgibt, erhält dein Adressbuch samt Geräteschlüssel. Der Schutz hängt deshalb daran,
  dass Vertraute vor dem Helfen wirklich nachfragen. Teil und Tresor liegen bei ihnen
  unverschlüsselt in der Datenbank des Browsers.
- **Postfach:** Damit Änderungen auch ankommen, wenn nicht beide gleichzeitig online sind,
  legt die App für jeden verbundenen Kontakt den Stand, den er sehen darf, verschlüsselt beim
  Vermittlungsdienst ab (ein Fach je Richtung, immer nur der letzte Stand, Verfall nach 180
  Tagen). Schlüssel und Kennung des Fachs berechnen beide Geräte aus dem eigenen privaten und
  dem öffentlichen Schlüssel des anderen (ECDH über P-256, HKDF, AES-256-GCM). Der Dienst kann
  den Inhalt nicht lesen. Er sieht aber, wann und von welcher Netzadresse ein Fach geschrieben
  oder abgeholt wird, und kann daraus schließen, welche Netzadressen miteinander zu tun haben.
  Wird ein Kontakt entfernt, überschreibt die App sein Fach mit einer leeren Karte.
  Es gibt keine Folgenlosigkeit: Wer später einen privaten Geräteschlüssel erbeutet und Fächer
  aufgezeichnet hat, kann sie nachträglich lesen. Der Geräteschlüssel dient zugleich dem
  Signieren und der Schlüsselvereinbarung. Die Umsetzung ist von niemandem außer dem Autor
  geprüft.
- **Karte als Link und gemeinsame Listen:** Die Angaben liegen verschlüsselt in Fächern
  beim Vermittlungsdienst (AES-256-GCM). Fach und Schlüssel entstehen aus einem zufälligen
  Geheimnis von 128 Bit, das nur im Link steht, hinter dem `#`. Dieser Teil der Adresse wird
  nicht an den Server gesendet. Der Dienst kann den Inhalt nicht lesen. Er sieht, wann und
  von welcher Netzadresse ein Fach geschrieben oder abgeholt wird, bei einer Liste also
  auch, welche Netzadressen dazugehören. Wer den Link hat, kann lesen und könnte ein Fach
  überschreiben. Deshalb ist jeder Eintrag mit dem Geräteschlüssel seines Urhebers signiert:
  Ein untergeschobener Inhalt wird nicht angezeigt, und das Gerät des Urhebers legt sein
  Fach beim nächsten Abgleich neu an. Nicht verhindern lässt sich, dass jemand mit dem Link
  einer Liste sich selbst einträgt, die Mitgliederliste vorübergehend leert oder den Namen
  der Liste ändert. Eine Verwaltung mit Rechten gibt es nicht, und andere Mitglieder lassen
  sich nicht entfernen. Ein zurückgezogener Link zeigt nichts mehr, was jemand schon
  übernommen hat, bleibt aber bei ihm. Einträge, die länger als 180 Tage niemand erneuert,
  verfallen. Die Umsetzung ist von niemandem außer dem Autor geprüft.
- **Postanschriften einsammeln:** Jeder Empfänger bekommt einen Link mit eigenem Geheimnis.
  Daraus entstehen zwei Fächer beim Vermittlungsdienst. Im ersten liegt die Anfrage (wer
  fragt, wofür, bis wann), signiert mit dem Geräteschlüssel des Fragenden. Im zweiten legt
  der Gast seine Antwort ab. Sie ist zusätzlich für den öffentlichen Schlüssel des Fragenden
  verschlüsselt (Einmalschlüssel des Gastes, ECDH über P-256, HKDF, AES-256-GCM): Lesen kann
  sie nur das Gerät des Fragenden und seine gekoppelten Geräte. Wer den Link später in die
  Hände bekommt, sieht Namen und Anlass der Anfrage und kann eine neue Antwort ablegen, die
  abgegebene Anschrift aber nicht lesen. Eine Antwort ist nicht signiert, denn ein Gast hat
  keinen Schlüssel. Dass sie von der gemeinten Person stammt, hängt deshalb daran, dass du
  den Link nur ihr schickst. Der Dienst sieht Zeitpunkte und Netzadressen. Nach dem Ablauf
  oder Widerruf nimmt die Gastseite nichts mehr an, und die App übernimmt keine Antwort mehr.
  Einmalige Antworten liegen danach nur noch im Adressbuch des Fragenden beim Anlass. Die
  verschlüsselten Fächer verfallen beim Dienst nach 180 Tagen.
- **Zurückgeschickte Karten:** Zu jedem Link gehören zwölf Fächer, in die Gäste ihre Karte legen.
  Sie ist für den öffentlichen Schlüssel des Eigentümers verschlüsselt (Verfahren wie bei den
  Postanschriften). Andere mit demselben Link können sie nicht lesen, wohl aber überschreiben
  oder alle Fächer belegen. Eine Rückkarte ist nicht signiert. Sie wird deshalb nie von selbst
  zu einem Kontakt, sondern wartet, bis du sie übernimmst.
- **Chat:** Nachrichten gehen ausschließlich über die direkte Verbindung (WebRTC/DTLS mit
  Einmalschlüsseln je Verbindung), nie über das Postfach. Beide Seiten weisen sich dabei mit
  ihrem Geräteschlüssel aus, gebunden an diese Leitung. Der Dienst sieht nur, dass zwei Geräte eine
  Verbindung aufbauen. Die Sicherheitszahl (SHA-256 über beide öffentlichen Schlüssel, 30 Ziffern)
  deckt auf, wenn sich beim ersten Verbinden jemand dazwischengeschaltet hat, sofern beide sie
  wirklich vergleichen. Der Verlauf liegt in einer eigenen Datenbank des Browsers, unverschlüsselt
  wie das Adressbuch, und geht weder in Sicherung und Tresor noch auf die eigenen anderen Geräte.
  Wie bei jeder Web-App musst du dem Server vertrauen, der dir die App ausliefert. Trägst du einen
  TURN-Server ein, laufen verschlüsselte Pakete unter Umständen über ihn. Er kann sie nicht lesen,
  der Satz „nicht über unseren Server“ in der App stimmt dann aber nicht mehr und ist anzupassen.
  Die Umsetzung ist von niemandem außer dem Autor geprüft.
- **Nur Karten gehen über das Postfach.** Verbinden, Vorstellen und das Hinterlegen bei
  Vertrauten brauchen weiterhin beide Geräte gleichzeitig.
- **Mehrere eigene Geräte:** Beim Koppeln gehen der private Geräteschlüssel und das ganze
  Adressbuch auf das neue Gerät. Die Übergabe ist mit einem Schlüssel aus zwei
  Einmalschlüsseln verschlüsselt (ECDH über P-256, HKDF, AES-256-GCM). Die Prüfzahl auf beiden
  Geräten schützt davor, dass sich jemand dazwischenschaltet, auch der Vermittlungsdienst.
  Sie schützt nur, wenn du die Zahlen wirklich vergleichst. Alle Geräte teilen denselben
  Schlüssel: Ein verlorenes Gerät lässt sich nicht einzeln aussperren. Der Abgleich läuft
  nur direkt, also wenn beide Geräte die App geöffnet haben. Bis dahin sehen Kontakte den
  Stand mit dem jüngeren Zeitstempel. Dafür müssen die Uhren deiner Geräte ungefähr stimmen.
  Spielst du auf einem Gerät eine alte Sicherung ein, während ein anderes Gerät den neueren
  Stand noch hat, kommen die neueren Änderungen beim nächsten Abgleich zurück. Die Umsetzung
  ist von niemandem außer dem Autor geprüft.
- Die Daten liegen unverschlüsselt in der Datenbank des Browsers. Wer Zugriff auf das
  entsperrte Gerät hat, kann sie lesen. Die Sicherungsdatei ist verschlüsselt.
- Wer einen Einladungscode oder -link abfängt, solange die Einladung offen ist, könnte sich an Stelle
  der eingeladenen Person verbinden. Deshalb nach dem Verbinden prüfen, ob der richtige Name
  erscheint, und beides nur an die gemeinte Person geben. Beim kurzen
  Code zum Vorlesen könnte das auch der Dienst selbst, beim Link nicht.

## Lizenz

Siehe [LICENSE](LICENSE).
