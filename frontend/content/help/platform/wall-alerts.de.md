# Wand-Alarme

*Lass dich benachrichtigen, wenn der Kurs eine Call- oder Put-Wand erreicht, durchbricht oder von ihr abprallt: in der App, per E-Mail oder in deinem eigenen Discord- oder Slack-Kanal.*

---

## Was Wand-Alarme tun

Wähle ein Symbol und seine Call-Wand, seine Put-Wand oder beide, und ZeroGEX meldet dir, wenn der Kurs dort ankommt. Du entscheidest, worüber du informiert wirst: wenn der Kurs die Wand erreicht, wenn die Wand bricht oder wenn sie hält, nachdem der Kurs sie erreicht hat.

Ein Alarm gilt der Wand, nicht einem festen Preis. Er folgt der Wand des jeweiligen Tages: Du richtest ihn einmal ein, und er arbeitet von einer Sitzung zur nächsten weiter.

Wand-Alarme sind in jedem bezahlten Plan enthalten, also in Basic und Pro. Im kostenlosen Plan zeigt die Alarmseite, was sie können, und verlinkt auf die Pläne. Sie sind eine eigene Funktion, getrennt von den [Signal-Triggern](/help/platform/alerts), die nur in der App erscheinen.

Wand-Alarme decken nur die Call- und die Put-Wand ab. Für den Gamma-Flip, Max Pain oder einen selbst gewählten Preis gibt es keinen ZeroGEX-Alarm. Mehrere Chart-Tools auf der Seite [Integrationen](/integrations) können dich auf deiner eigenen Plattform benachrichtigen, wenn der Kurs eines der Levels erreicht, die sie einzeichnen.

## Einen Alarm einrichten

1. Öffne [Wand-Alarme](/account/alerts). Dorthin kommst du auch über die Glocke in der Kopfzeile, den Abschnitt **Wand-Alarme** auf deiner Seite [Konto](/account) oder die kleine Glocke auf den Karten **Call Wall** und **Put Wall** in der Level-Leiste (im Haupt-Dashboard, im Gamma Terminal und auf anderen Seiten). Diese Glocke öffnet den Editor mit Symbol und Wand bereits ausgewählt.
2. Klicke auf **Neuer Alarm** oder unter **Die Wände von heute** neben einer Wand auf **Alarm setzen**.
3. Wähle das **Symbol** und dann die **Wand**: **Call-Wand**, **Put-Wand** oder **Beide**.
4. Unter **Benachrichtige mich, wenn** hakst du die gewünschten Ereignisse an.
5. Stelle die **Mindeststärke der Wand** und den **Rauschfilter** ein, auf Wunsch auch die **Berührungstoleranz** (alles unten erklärt). **Ausgewogen** ist ein guter Startpunkt.
6. Unter **Zustellen per** lässt du **In der App** an und nimmst **E-Mail** oder **Discord oder Slack** dazu, wenn du Alarme auch abseits des Bildschirms willst.
7. Unter **Laufzeit** wählst du **Jeden Tag** oder **Nur heute** und klickst dann auf **Alarm speichern**.

Während du bearbeitest, zeigt das Feld **Gerade jetzt** die heutige Wand des Symbols, wie stark sie ist und ob dieser Alarm bei ihr auslösen würde. Hast du noch keine Alarme, bietet die Seite drei Vorlagen zum Start: die SPX-Put-Wand nur für starke Wände, die Call- und Put-Wand von SPY auf Ausgewogen und die QQQ-Wände nur für Brüche.

Das Menü **Symbol** listet jedes Symbol, für das Alarme laufen, darunter SPX, SPY, NDX und QQQ. Du handelst ES oder NQ? Setze den Alarm auf SPX oder NDX: Die Futures-Wände werden aus den Indexoptionen abgeleitet. Die Glocke auf einer ES- oder NQ-Wandkarte erledigt das für dich.

## Wann ein Ereignis auslöst

**Der Kurs erreicht die Wand.** Der Kurs erreicht die Wand nach einer Annäherung oder kommt ihr bis auf deine Berührungstoleranz nahe. Hin und Her an einer Wand ist ein einziger Alarm, nicht einer pro Tick: Die Wand wird erst wieder scharf, wenn sich der Kurs deutlich entfernt hat, und dieser Abstand passt sich der Marktgeschwindigkeit an. Kommt der Kurs später am Tag für einen weiteren Test zurück, sagt dir der Alarm, der wievielte Test es ist.

**Die Wand bricht.** Ein Bruch braucht mehrere 1-Minuten-Schlusskurse in Folge jenseits der Wand, um einen volatilitätsabhängigen Puffer, sodass ein Docht oder ein Fehlausbruch nicht zählt. Wie viele Schlusskurse es braucht, hängt vom Rauschfilter ab. Eine gebrochene Wand bleibt für den Rest des Tages still, und ein Bruch wird nie durch eine Pause zurückgehalten.

**Die Wand hält.** Nach einer Berührung schließt der Kurs mit klarem Abstand wieder von der Wand entfernt. Ein Halt wird nur nach einer Berührung gemeldet, für die du alarmiert wurdest.

## Filter, die für Ruhe sorgen

### Mindeststärke der Wand

Jede Wand wird nach ihrem Dollar-Gamma mit den Wänden desselben Symbols der letzten 30 Tage zur gleichen Uhrzeit verglichen, daher bedeutet *Stark* bei SPY dasselbe wie bei NDX. Stelle den Regler auf die kleinste Wand, über die du informiert werden willst:

| Einstellung | Alarmiert bei Wänden ab |
| --- | --- |
| Jede Wand | Ohne Untergrenze |
| Mäßig oder stärker | Dem 25. Perzentil |
| Überdurchschnittlich oder stärker | Dem 50. Perzentil |
| Stark oder stärker | Dem 75. Perzentil (dem obersten Viertel) |
| Sehr stark oder stärker | Dem 90. Perzentil |

Eine Wand, deren Stärke noch nicht bewertet ist, erscheint als *Nicht bewertet*, und jede Einstellung über **Jede Wand** löst bei ihr nicht aus.

### Rauschfilter

| Rauschfilter | Was er tut |
| --- | --- |
| Reaktiv | Früheste Warnung. Alarm, wenn der Kurs sich nähert; Brüche nach 3 Schlusskursen. Mehr Alarme. |
| Ausgewogen | Empfohlen. Der Kurs muss die Wand erreichen; Brüche nach 5 Schlusskursen; 20 Minuten Pause. |
| Konservativ | Die wenigsten Alarme. Der Kurs muss sich deutlich entfernen, bevor eine Wand erneut alarmiert; Brüche brauchen 10 Schlusskurse. |

Die Abstände hinter jedem Filter passen sich der Marktgeschwindigkeit an, damit ein ruhiger Morgen und ein schneller Nachmittag fair bewertet werden.

### Berührungstoleranz

Wie nah der Kurs kommen muss, damit eine Berührung zählt: So löst auch eine Abweisung wenige Cent vor der Wand aus. **Auto** folgt dem Rauschfilter, oder du wählst eine feste Toleranz, angegeben in Prozent der Wand. Breiter warnt früher und erfasst mehr Beinahe-Berührungen; enger wartet auf eine echte Berührung. Der Editor zeigt, was deine Einstellung bei der heutigen Wand bedeutet: Bei einer SPX-Wand auf 7,700 sind 0,05 % etwa 3,9 Punkte.

## Wo dich Alarme erreichen

Unter **Zustellen per** wählst du einen oder mehrere Wege:

- **In der App** - die Glocke in der Kopfzeile zeigt deine letzten Alarme mit der Zahl der ungelesenen, und ein Pop-up erscheint, solange ZeroGEX geöffnet ist. Die Liste **Letzte Alarme** auf der Alarmseite bewahrt sie ebenfalls auf.
- **E-Mail** - braucht eine bestätigte E-Mail-Adresse. Alarme aus derselben Minute kommen als eine E-Mail.
- **Discord oder Slack** - postet in deinen eigenen Kanal, eine Nachricht pro Gruppe von Alarmen, mit demselben Text wie die E-Mail. Verbinde den Kanal zuerst (siehe [Discord oder Slack verbinden](/help/platform/wall-alerts#discord-oder-slack-verbinden)).
- **SMS** - als *Demnächst* gekennzeichnet. Sie lässt sich noch nicht auswählen.

Alarm-E-Mails und Nachrichten in Discord oder Slack sind auf Englisch, wie jede E-Mail von ZeroGEX.

**Desktop-Benachrichtigungen** sind ein eigener Schalter auf der Alarmseite, der für jeden Browser einzeln gilt. Sind sie an, erscheint ein Alarm, der eintrifft, während ZeroGEX in einem Tab im Hintergrund geöffnet ist, zusätzlich als Systembenachrichtigung. Sie funktionieren nur, solange ZeroGEX in einem Browser-Tab geöffnet ist; für Alarme bei geschlossener Seite nutze E-Mail oder Discord oder Slack. Blockiert dein Browser sie, erlaube Benachrichtigungen für diese Seite in seinen Einstellungen.

### Alarm-E-Mails abbestellen

Jede Alarm-E-Mail enthält den Link **Stop wall-alert emails**. Bestätigst du, wird E-Mail bei all deinen Wand-Alarmen abgeschaltet; die Alarme laufen in der App weiter, und jede andere E-Mail von ZeroGEX bleibt unberührt. Der Abmelde-Button deines Mailprogramms bewirkt dasselbe. Um E-Mail nur bei einem Alarm abzuschalten, bearbeite stattdessen diesen Alarm und entferne den Haken bei **E-Mail**.

### Discord oder Slack verbinden

1. Kopiere eine Webhook-Adresse für den Kanal. In Discord: Kanal bearbeiten → Integrationen → Webhooks → Neuer Webhook → Webhook-URL kopieren. In Slack: Erstelle eine App mit aktivierten Incoming Webhooks, füge dem Kanal einen Webhook hinzu und kopiere seine URL.
2. Füge sie auf der Alarmseite unter **Discord & Slack** ein und klicke auf **Verbinden**. ZeroGEX sendet vor dem Speichern eine Testnachricht in den Kanal.
3. Hake bei jedem Alarm, der dort gepostet werden soll, unter **Zustellen per** die Option **Discord oder Slack** an.

Es kann immer nur ein Webhook verbunden sein: **Ersetzen** tauscht ihn aus, und **Test senden** prüft ihn, wann immer du willst. Wird der Webhook auf der Seite von Discord oder Slack gelöscht, pausiert das Posten, und die Alarmseite fragt nach einer neuen Adresse.

## Was ein Alarm dir sagt

Ein Alarm beginnt mit dem Ereignis, etwa *SPX: Put-Wand bei 7,800 erreicht*, dann folgt, was der Kurs getan hat: bei einer Berührung der Kurs und wie weit er von der Wand entfernt ist. Darunter stehen die Stärke der Wand (zum Beispiel *Starke Wand · 88. Perzentil der letzten 30 Tage zu dieser Uhrzeit*) und, wo es passt, der wievielte Test des Tages es ist oder, nach einem Bruch, wo die nächste Wand jetzt liegt.

Bei einer Berührung ergänzt eine Zeile **Historie**, wo unsere Forschungsstichprobe groß genug ist, wie oft die Call- oder Put-Wände dieses Symbols innerhalb einer festen Zeit nach einem Test gebrochen sind, meist innerhalb einer Stunde. Das ist eine Basisrate für das Symbol, keine Prognose für diese Wand. [Wie oft brechen Gamma Walls tatsächlich?](/education/how-often-do-gamma-walls-break) zeigt, wie oft Wände brechen und welche Faktoren einen Bruch vorhergesagt haben und welche nicht.

Alarme sind informative Marktdaten, keine Finanzberatung.

## Wann Alarme laufen

Alarme laufen nur in der regulären Sitzung, 9:30 bis 16:00 Uhr ET. Hängt der Datenfeed hinterher, werden Alarme ausgesetzt statt veraltet gesendet.

Ein Alarm mit **Jeden Tag** läuft an jedem Handelstag, bis du ihn pausierst oder löschst. **Nur heute** läuft bis zum Schluss dieser Sitzung und schaltet sich dann selbst ab; schalte ihn an einem beliebigen Tag wieder ein, um ihn erneut laufen zu lassen.

Jeder Alarm unter **Deine Alarme** hat einen Schalter (**Aktiv** oder **Pausiert**) sowie **Bearbeiten** und **Löschen**. Läuft dein Plan aus, bleiben deine Alarme erhalten und laufen von selbst weiter, sobald er wieder aktiv ist.

## Wand-Alarme über die API (Pro)

Mit Pro kann dein eigener Code jeden Wand-Alarm in dem Moment empfangen, in dem er auslöst, mit deinem API-Schlüssel und ohne gespeicherten Alarm: `GET /api/alerts/walls/stream` liefert sie als Server-Sent Events, und `GET /api/alerts/walls/events` stellt sie seitenweise bereit, wenn du lieber abfragst. Siehe [API-Zugang & Schlüssel](/help/platform/api-access#polling-vs-streaming).

## Siehe auch

- [Signalalarme](/help/platform/alerts)
- [E-Mail-Einstellungen](/help/platform/email-preferences)
- [Das Gamma Terminal nutzen](/help/platform/gamma-terminal)
- [API-Zugang & Schlüssel (Pro)](/help/platform/api-access)
