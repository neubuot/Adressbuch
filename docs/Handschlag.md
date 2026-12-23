# Handschlag: Format und Nachweis

Stand: Formatversion 1, App-Version 0.12.0 (Dezember 2026)

Ein Handschlag hält fest, was zwei verbundene Kontakte ausgemacht haben. Beide unterschreiben
denselben Text. Eine Prüfsumme davon gelangt in die Doichain, eine öffentliche Blockchain.
Diese Seite beschreibt das Format so genau, dass sich ein Beleg auch ohne diese App prüfen lässt.

## Was ein Beleg zeigt

- Die Inhaber zweier Schlüssel haben genau diesem Text und diesem Foto zugestimmt.
- Text, Foto, Namen und Zeiten sind seither unverändert.
- Mit Nachweis: Der fertige Handschlag bestand spätestens zur Zeit des genannten Blocks.

## Was er nicht zeigt

- Ob der Inhalt stimmt.
- Welche Menschen hinter den Schlüsseln stehen. Die Namen haben beide selbst angegeben.
- Wann genau unterschrieben wurde. Die Zeiten von Vorschlag und Zusage stammen von den Geräten.
- Ob eine Abmachung rechtlich bindet. Die Unterschriften sind keine qualifizierten
  elektronischen Signaturen im Sinne der eIDAS-Verordnung. Schreibt ein Gesetz eine Form vor,
  ersetzt ein Handschlag sie nicht.

## Die Datei

```json
{
  "type": "adressbuch-handschlag",
  "v": 1,
  "terms": "{\"at\":\"2026-12-23T10:00:00.000Z\",\"from\":{…},…}",
  "offer": "<Unterschrift des Vorschlags>",
  "accept": { "at": "2026-12-23T10:05:00.000Z", "sig": "<Unterschrift der Zusage>" },
  "photo": "data:image/jpeg;base64,…",
  "proof": { "root": "…", "path": [{ "side": "r", "hash": "…" }], "block": 445100, "time": "…", "txid": "…" }
}
```

`terms` ist die Abmachung als Text, genau so, wie sie unterschrieben wurde: JSON ohne
Leerraum, Schlüssel nach dem Alphabet sortiert. Sie enthält `at` (Zeit), `from` und `to` (je
`key` und `name`), `id`, `salt` (Zufallswert), `text`, `v` und, falls ein Foto dabei ist, `photo` (SHA-256
des Fotos in der Form, in der es im Beleg steht). Weicht die Form ab oder steht etwas Zusätzliches darin, lehnt
die App den Beleg ab. So kann nichts unterschrieben sein, was sie nicht anzeigt.

`photo` und `proof` dürfen fehlen.

## Unterschriften

ECDSA mit P-256 und SHA-256, dieselben Schlüssel wie beim Verbinden zweier Kontakte.
Schlüssel stehen in Base64 als öffentlicher Schlüssel im Format SPKI (DER), Unterschriften in
Base64 als 64 Byte (r und s). Unterschrieben wird jeweils ein Text in UTF-8. `T` ist der SHA-256 von `terms` als 64 Hexzeichen.

| Unterschrift | Schlüssel | Text |
| --- | --- | --- |
| `offer` | `from.key` | `adressbuch-handschlag-v1\|vorschlag\|T` |
| `accept.sig` | `to.key` | `adressbuch-handschlag-v1\|zusage\|T\|<accept.at>` |

## Der Weg in die Doichain

1. **Prüfsumme des Belegs:** SHA-256 von
   `{"accept":{"at":…,"sig":…},"offer":…,"terms":"T","v":1}`, wieder sortiert und ohne Leerraum.
2. **Blatt:** `SHA-256(0x00 || Prüfsumme als 32 Byte)`
3. **Knoten:** `SHA-256(0x01 || links || rechts)`. `path` nennt von unten nach oben den
   Nachbarn und seine Seite (`l` links, `r` rechts).
4. **Wurzel:** Das Ergebnis muss `root` sein. In der Doichain steht sie als Name `poe/<root>`.
   Nachschlagen lässt sie sich zum Beispiel unter `https://verifile.it/#<root>`.

Der Dienst fasst einmal am Tag alle neuen Prüfsummen zu einem solchen Baum zusammen. In der
Doichain steht nur die Wurzel mit dem Hinweis „P2P-Adressbuch, Sammelnachweis“. Der Zufallswert
in `terms` verhindert, dass jemand einen Inhalt durch Ausprobieren errät.

## Austausch zwischen den Geräten

Sind beide online, gehen Vorschlag, Zusage, Ablehnung und Rückzug direkt über die
verschlüsselte Verbindung (`HANDSHAKE`, `HANDSHAKE_PHOTO`). Sonst warten sie verschlüsselt in
Fächern des Postfachs, getrennt von den Karten. Jede Seite wiederholt eine Meldung, bis die
andere sie bestätigt. Eine Zusage gilt auch dann, wenn der Vorschlag inzwischen zurückgezogen
wurde, die zusagende Seite davon aber noch nichts wusste.
