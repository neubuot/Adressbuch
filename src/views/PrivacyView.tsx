/**
 * Datenschutzhinweis für den Betrieb unter adr.sendlabs.de.
 *
 * Ändert sich etwas daran, was die App oder der Server verarbeitet, gehört die
 * Änderung auch hierher (neuer Dienst, andere Frist, Import aus Google oder
 * Microsoft eingeschaltet). Wer die App selbst betreibt, braucht einen eigenen Text.
 */

import { OPERATOR } from '../operator';
import { Page, Section } from '../ui/Page';

/** Datum der letzten inhaltlichen Änderung */
const UPDATED = '24. Dezember 2026';

const mail = <a href={`mailto:${OPERATOR.email}`}>{OPERATOR.email}</a>;

export const PrivacyView: React.FC<{ back: { href: string; label: string } }> = ({ back }) => (
  <Page title="Datenschutzhinweis" lead={`Stand: ${UPDATED}`} back={back}>
    <Section title="Das Wichtigste in Kürze">
      <div className="stack small prose">
        <ul>
          <li>Dein Adressbuch liegt auf deinem Gerät. Ein Konto gibt es nicht.</li>
          <li>Inhalte, die über unseren Server gehen, hat dein Gerät vorher verschlüsselt. Wir können sie nicht lesen.</li>
          <li>Chats laufen nur direkt zwischen zwei Geräten. Wir erhalten sie nicht, auch nicht verschlüsselt.</li>
          <li>Bestätigst du einen Handschlag, erhalten wir eine Prüfsumme davon, aber weder Inhalt noch Namen. Einmal am Tag schreiben wir eine gemeinsame Prüfsumme aller neuen Handschläge in eine öffentliche Blockchain. Dort lässt sie sich nicht mehr löschen.</li>
          <li>Die App enthält keine Werbung, keine Statistik und keine Cookies.</li>
          <li>Unser Server sieht wie jeder Webserver deine IP-Adresse und den Zeitpunkt des Zugriffs.</li>
          <li>Beim direkten Verbinden mit einem Kontakt erfährt ein Hilfsserver von Google deine IP-Adresse.</li>
        </ul>
      </div>
    </Section>

    <Section title="1. Wer verantwortlich ist">
      <div className="stack small prose">
        <p>
          {OPERATOR.name}, {OPERATOR.street}, {OPERATOR.city}, {OPERATOR.country}
          <br />
          E-Mail: {mail}
        </p>
        <p>Schreib uns an diese Adresse, wenn du Fragen zum Datenschutz hast.</p>
      </div>
    </Section>

    <Section title="2. Was auf deinem Gerät gespeichert wird">
      <div className="stack small prose">
        <p>Die App speichert im Browser deines Geräts deine Karte, deine Kontakte, Notizen, Chats, Freigaben, Schlüssel und Einstellungen. Dazu kommen die Programmdateien, damit die App auch ohne Netz startet. Diese Daten sind dort nicht zusätzlich verschlüsselt. Schütze dein Gerät deshalb mit einer Sperre.</p>
        <p>Ohne diese Speicherung kann die App nicht arbeiten. Sie ist nach § 25 Abs. 2 Nr. 2 TDDDG ohne Einwilligung erlaubt. Du löschst alles, indem du in den Einstellungen deines Browsers die Daten dieser Website entfernst. Eine Kopie haben wir nicht. Lege vorher eine Sicherung an, wenn du dein Adressbuch behalten willst.</p>
      </div>
    </Section>

    <Section title="3. Aufruf der App">
      <div className="stack small prose">
        <p>Beim Aufruf überträgt dein Browser technische Angaben an unseren Server: IP-Adresse, Zeitpunkt, aufgerufene Adresse, Antwort des Servers, übertragene Menge und Kennung des Browsers, dazu gegebenenfalls die zuvor besuchte Seite. Wir speichern sie in Protokollen, um die App sicher zu betreiben und Störungen und Angriffe zu erkennen. Die Protokolle werden täglich gewechselt und nach etwa zwei Wochen gelöscht.</p>
        <p>Der Teil eines Links hinter dem Zeichen # bleibt in deinem Browser. Dort stecken die Schlüssel zu geteilten Karten und Listen. Wir sehen sie nicht.</p>
        <p>Rechtsgrundlage ist unser berechtigtes Interesse an einem sicheren und stabilen Betrieb (Art. 6 Abs. 1 lit. f DSGVO).</p>
      </div>
    </Section>

    <Section title="4. Vermittlung zwischen zwei Geräten">
      <div className="stack small prose">
        <p>Damit sich zwei Geräte finden, hält die App eine Verbindung zu unserem Vermittlungsdienst, solange sie geöffnet ist. Er verarbeitet deine IP-Adresse, eine zufällige Kennung, zufällige Raumcodes und technische Verbindungsdaten. Zu den Verbindungsdaten können IP-Adressen deines Geräts gehören. Der Dienst hält das nur im Arbeitsspeicher. Aufbau und Ende der Verbindung können im Protokoll nach Abschnitt 3 stehen.</p>
        <p>Rechtsgrundlage ist die Bereitstellung der App, die du nutzen möchtest (Art. 6 Abs. 1 lit. b DSGVO).</p>
      </div>
    </Section>

    <Section title="5. Postfach für verschlüsselte Karten">
      <div className="stack small prose">
        <p>Ist dein Kontakt nicht online, wartet deine Änderung in einem Fach auf unserem Server. Auch geteilte Karten, zurückgeschickte Karten, gemeinsame Listen und Anfragen nach Postanschriften nutzen solche Fächer. Den Inhalt verschlüsselt dein Gerät. Wir sehen nur eine zufällig aussehende Kennung, die Größe, den Zeitpunkt und die IP-Adresse des Zugriffs.</p>
        <p>Aus Zeitpunkten und IP-Adressen ließe sich theoretisch schließen, welche Geräte miteinander zu tun haben. Wir werten das nicht aus.</p>
        <p>Ein Fach enthält immer nur den letzten Stand. Es wird gelöscht, wenn es 180 Tage lang nicht erneuert wurde. Deine App erneuert benutzte Fächer regelmäßig. Ziehst du einen Kartenlink zurück, überschreibt die App den Inhalt sofort. Entfernst du einen Kontakt, überschreibt die App sein Fach mit einer leeren Karte, sofern das Postfach eingeschaltet ist.</p>
        <p>Lädst du jemanden ein, legt deine App die Einladung verschlüsselt ab: deinen Namen, den öffentlichen Schlüssel deines Geräts und die Frist. Nimmt die andere Person an, legt ihre App ebenso ihren Namen und ihren öffentlichen Schlüssel ab. Lesen kann das nur, wer den Einladungslink hat. Wir haben ihn nicht. Der Link gilt eine Stunde, nach dem Teilen sieben Tage, und nur für eine Person. Ist die Frist vorbei, sieht dein Gerät beim nächsten Öffnen einmal nach, ob jemand rechtzeitig angenommen hat, spätestens 30 Tage danach. Der Dienst löscht beides wie jedes Fach nach 180 Tagen.</p>
        <p>Das Postfach für verbundene Kontakte kannst du in der App unter „Mehr → Weitere Funktionen“ ausschalten. Schon abgelegte Fächer verfallen dann ebenfalls nach dieser Frist.</p>
        <p>Um Missbrauch zu begrenzen, zählen wir Anfragen je IP-Adresse. Diese Zähler liegen nur kurz im Arbeitsspeicher.</p>
        <p>Rechtsgrundlage ist die Bereitstellung der App (Art. 6 Abs. 1 lit. b DSGVO), für die Zähler unser berechtigtes Interesse am Schutz vor Missbrauch (Art. 6 Abs. 1 lit. f DSGVO). Soweit Karten Angaben über andere Menschen enthalten, stützen wir die verschlüsselte Zwischenlagerung ebenfalls auf unser berechtigtes Interesse, die App bereitzustellen (Art. 6 Abs. 1 lit. f DSGVO).</p>
      </div>
    </Section>

    <Section title="6. Handschläge und Nachweis auf der Doichain">
      <div className="stack small prose">
        <p>Schlägst du einem Kontakt einen Handschlag vor, erhält er Text, Foto, eure beiden Namen und Schlüssel. Sie gehen direkt an sein Gerät oder warten verschlüsselt in einem Fach nach Abschnitt 5. Wir können sie nicht lesen.</p>
        <p>Habt ihr beide zugestimmt, reichen eure Geräte eine Prüfsumme bei uns ein. Sie besteht aus 64 Zeichen, aus denen sich weder Inhalt noch Namen ablesen lassen. Wir sehen dabei auch die IP-Adresse. Beide Geräte reichen dieselbe Prüfsumme ein. Daraus ließe sich theoretisch schließen, dass sie zusammengehören. Wir werten das nicht aus und speichern die IP-Adresse nicht zur Prüfsumme.</p>
        <p>Einmal am Tag fassen wir alle neuen Prüfsummen zu einer einzigen zusammen und schreiben nur diese in die Doichain. Das ist eine öffentliche Blockchain, aus der sich nichts mehr löschen lässt. Von einem einzelnen Handschlag steht dort nichts. Die eingereichten Prüfsummen löschen wir nach etwa 400 Tagen.</p>
        <p>Prüfst du einen Beleg, bleibt die Datei auf deinem Gerät. Dein Browser fragt nur die zusammengefasste Prüfsumme bei verifile.it ab, einem öffentlichen Zugang zur Doichain. Dieser Server erfährt dabei deine IP-Adresse.</p>
        <p>Rechtsgrundlage ist die Bereitstellung der Funktion, die du nutzen möchtest (Art. 6 Abs. 1 lit. b DSGVO). Betrifft ein Handschlag andere Menschen, stützen wir uns auf unser berechtigtes Interesse, die App bereitzustellen (Art. 6 Abs. 1 lit. f DSGVO).</p>
      </div>
    </Section>

    <Section title="7. Direkte Verbindung und Hilfsserver von Google">
      <div className="stack small prose">
        <p>Sind beide Geräte online, tauschen sie Karten direkt und verschlüsselt aus. Dafür muss dein Gerät seine öffentliche IP-Adresse kennen. Es fragt sie bei einem Hilfsserver ab (STUN, stun.l.google.com). Das geschieht, wenn eine direkte Verbindung aufgebaut wird und wenn du in der App das Netz prüfst. Google erfährt dabei deine IP-Adresse und den Zeitpunkt, aber weder deine Kontakte noch Inhalte.</p>
        <p>Anbieter ist Google. Dabei können Daten in die USA gelangen. Die Google LLC ist nach dem Datenschutzrahmen EU-USA zertifiziert, für den ein Angemessenheitsbeschluss der EU-Kommission besteht (Art. 45 DSGVO). Mehr dazu steht unter <a href="https://policies.google.com/privacy" target="_blank" rel="noopener noreferrer">https://policies.google.com/privacy</a>. Rechtsgrundlage ist unser berechtigtes Interesse an einer direkten Verbindung ohne Umweg über unseren Server (Art. 6 Abs. 1 lit. f DSGVO).</p>
        <p>Chat-Nachrichten gehen ausschließlich über diese direkte Verbindung. Ist dein Kontakt nicht da, warten sie auf deinem Gerät und nicht bei uns. Unser Server vermittelt nur die Verbindung nach Abschnitt 4. Gespeichert wird der Chat auf deinem Gerät und auf dem deines Kontakts, je Kontakt höchstens die letzten 2.000 Nachrichten. Du kannst ihn auf deinem Gerät jederzeit löschen. Auf dem anderen Gerät bleibt er dann stehen.</p>
        <p>Bei einer direkten Verbindung erfährt auch das Gerät deines Kontakts deine IP-Adresse. Das ist bei dieser Technik nicht zu vermeiden.</p>
      </div>
    </Section>

    <Section title="8. Wer deine Angaben sieht">
      <div className="stack small prose">
        <p>Deine Kontakte sehen nur, was du für sie freigibst. Wer einen Kartenlink hat, sieht die Angaben dieses Links. In einer gemeinsamen Liste sehen alle Teilnehmer die dort eingetragenen Angaben. Du kannst Freigaben ändern und Links zurückziehen. Was jemand schon gesehen oder gespeichert hat, lässt sich nicht zurückholen.</p>
        <p>Ein Bild auf deiner Karte ist freiwillig. Dein Gerät verkleinert es und lässt dabei Zusatzangaben wie den Aufnahmeort weg. Das Original wird nicht übertragen. Das verkleinerte Bild sehen nur die Kontakte, Links und Listen, für die du es einschaltest.</p>
        <p>Importierst du Kontakte aus einer Datei oder dem Telefonbuch, bleiben sie zunächst auf deinem Gerät. Auf das Telefonbuch greift die App nur zu, wenn du das auslöst und die Kontakte selbst auswählst.</p>
        <p>Einige Schaltflächen öffnen andere Dienste, zum Beispiel WhatsApp, eine Karte von Apple oder OpenStreetMap, LinkedIn, Xing oder GitHub. Erst wenn du sie antippst, erhält der Dienst Daten, etwa die Telefonnummer oder die Anschrift, die du öffnen willst. Dann gelten dessen Datenschutzhinweise.</p>
      </div>
    </Section>

    <Section title="9. Unser Dienstleister">
      <div className="stack small prose">
        <p>Der Server steht in einem Rechenzentrum der Hetzner Online GmbH, Industriestr. 25, 91710 Gunzenhausen, am Standort Falkenstein in Deutschland. Hetzner arbeitet in unserem Auftrag und nach unserer Weisung (Art. 28 DSGVO).</p>
        <p>Wir verkaufen keine Daten. An andere geben wir sie nur weiter, wenn wir gesetzlich dazu verpflichtet sind.</p>
      </div>
    </Section>

    <Section title="10. Wenn du uns schreibst">
      <div className="stack small prose">
        <p>Schreibst du uns eine E-Mail, verarbeiten wir deine Angaben, um dir zu antworten. Rechtsgrundlage ist unser berechtigtes Interesse an der Beantwortung (Art. 6 Abs. 1 lit. f DSGVO). Wir löschen die Nachricht, sobald sie erledigt ist und keine gesetzliche Aufbewahrungspflicht besteht.</p>
      </div>
    </Section>

    <Section title="11. Musst du Daten angeben?">
      <div className="stack small prose">
        <p>Nein. Ohne IP-Adresse kann dein Gerät unseren Server aber nicht erreichen. Welche Angaben auf deiner Karte stehen, entscheidest du. Automatisierte Entscheidungen oder Profile gibt es nicht.</p>
      </div>
    </Section>

    <Section title="12. Deine Rechte">
      <div className="stack small prose">
        <p>Du hast nach der DSGVO das Recht auf Auskunft (Art. 15), Berichtigung (Art. 16), Löschung (Art. 17), Einschränkung der Verarbeitung (Art. 18) und Datenübertragbarkeit (Art. 20).</p>
        <p className="note"><strong>Widerspruch (Art. 21 DSGVO):</strong> Verarbeiten wir Daten auf Grundlage eines berechtigten Interesses, kannst du aus Gründen, die sich aus deiner besonderen Situation ergeben, jederzeit widersprechen. Eine E-Mail an {mail} genügt.</p>
        <p>Wir kennen weder deinen Namen noch den Inhalt der Fächer. Einem Menschen können wir ein Fach deshalb in der Regel nicht zuordnen (Art. 11 DSGVO). Karten auf deinem Gerät änderst und löschst du selbst. Geht es um Angaben, die ein anderer Nutzer über dich gespeichert hat, wende dich bitte an diese Person.</p>
        <p>Du kannst dich bei einer Datenschutzaufsicht beschweren. Für uns zuständig ist das Bayerische Landesamt für Datenschutzaufsicht, Promenade 18, 91522 Ansbach, <a href="https://www.lda.bayern.de" target="_blank" rel="noopener noreferrer">https://www.lda.bayern.de</a>.</p>
      </div>
    </Section>

    <Section title="13. Änderungen">
      <div className="stack small prose">
        <p>Ändert sich die App, passen wir diesen Hinweis an. Es gilt die Fassung, die in der App steht.</p>
      </div>
    </Section>
  </Page>
);
