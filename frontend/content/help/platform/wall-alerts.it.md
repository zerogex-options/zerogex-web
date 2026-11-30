# Avvisi sui muri

*Ricevi un avviso quando il prezzo raggiunge un muro call o put, lo rompe o ci rimbalza: nell'app, via email o nel tuo canale Discord o Slack.*

---

## Cosa fanno gli avvisi sui muri

Scegli un simbolo e il suo muro call, il suo muro put o entrambi, e ZeroGEX ti avvisa quando il prezzo ci arriva. Decidi tu di cosa essere avvisato: il prezzo che raggiunge il muro, il muro che si rompe o il muro che tiene dopo un contatto.

Un avviso è legato al muro, non a un prezzo fisso. Segue il muro di ogni giorno, quindi lo imposti una volta e continua a funzionare da una sessione all'altra.

Gli avvisi sui muri sono inclusi in tutti i piani a pagamento, Basic e Pro. Con il piano gratuito, la pagina degli avvisi mostra cosa fanno e rimanda ai piani. Sono una funzione separata dai [trigger dei segnali](/help/platform/alerts), che compaiono solo nell'app.

Gli avvisi sui muri coprono solo i muri call e put. Non esiste un avviso ZeroGEX per il gamma flip, il max pain o un prezzo scelto da te. Diversi strumenti grafici della pagina [Integrazioni](/integrations) possono avvisarti sulla tua piattaforma quando il prezzo raggiunge uno dei livelli che disegnano.

## Impostare un avviso

1. Apri [Avvisi sui muri](/account/alerts). Ci arrivi anche dalla campanella nell'intestazione del sito, dalla sezione **Avvisi sui muri** della tua pagina [Account](/account) o dalla piccola campanella sulle schede **Call Wall** e **Put Wall** nella striscia dei livelli (nella Dashboard principale, nel Gamma Terminal e in altre pagine). Quella campanella apre l'editor con il simbolo e il muro già scelti.
2. Fai clic su **Nuovo avviso**, oppure su **Avvisami** accanto a un muro in **I muri di oggi**.
3. Scegli il **Simbolo**, poi il **Muro**: **Muro call**, **Muro put** o **Entrambi**.
4. In **Avvisami quando**, seleziona gli eventi che ti interessano.
5. Imposta la **Forza minima del muro** e il **Filtro del rumore** e, se vuoi, la **Tolleranza di contatto** (tutto spiegato più sotto). **Bilanciato** è un buon punto di partenza.
6. In **Ricevi su**, lascia attivo **Nell'app** e aggiungi **Email** o **Discord o Slack** se vuoi gli avvisi anche lontano dallo schermo.
7. In **Durata**, scegli **Ogni giorno** o **Solo oggi**, poi fai clic su **Salva avviso**.

Mentre modifichi, il riquadro **In questo momento** mostra il muro di oggi per quel simbolo, quanto è forte e se questo avviso scatterebbe. Se non hai ancora avvisi, la pagina ne propone tre da cui partire: il muro put di SPX solo per muri forti, i muri call e put di SPY su Bilanciato e i muri di QQQ solo per le rotture.

Il menu **Simbolo** elenca tutti i simboli su cui sono disponibili gli avvisi, tra cui SPX, SPY, NDX e QQQ. Fai trading su ES o NQ? Imposta l'avviso su SPX o NDX: i muri dei futures derivano dalle opzioni sull'indice. La campanella su una scheda di muro di ES o NQ lo fa per te.

## Quando scatta ogni evento

**Il prezzo raggiunge il muro.** Il prezzo arriva al muro, o entro la tua tolleranza di contatto, dopo esservisi avvicinato. Le oscillazioni intorno a un muro valgono un solo avviso, non uno per tick: il muro si riarma solo quando il prezzo se ne allontana nettamente, e quella distanza si adatta alla velocità del mercato. Se più tardi il prezzo torna per un altro test, l'avviso dice di quale test della giornata si tratta.

**Il muro si rompe.** Una rottura richiede diverse chiusure a 1 minuto consecutive oltre il muro, di un margine proporzionale alla volatilità, così uno spike o un falso breakout non contano. Quante chiusure servono dipende dal filtro del rumore. Un muro rotto resta silenzioso per il resto della giornata, e una rottura non viene mai trattenuta da una pausa.

**Il muro tiene.** Dopo un contatto, il prezzo chiude lontano dal muro con un margine netto. La tenuta viene inviata solo dopo un contatto per cui hai ricevuto l'avviso.

## Filtri che tengono basso il rumore

### Forza minima del muro

Ogni muro viene classificato in base alla sua gamma in dollari rispetto ai muri dello stesso simbolo negli ultimi 30 giorni alla stessa ora, quindi *Forte* significa la stessa cosa su SPY e su NDX. Porta il cursore sul muro più piccolo di cui vuoi essere avvisato:

| Impostazione | Avvisa per muri a partire dal |
| --- | --- |
| Qualsiasi muro | Nessun minimo |
| Moderato o superiore | 25° percentile |
| Sopra la media o superiore | 50° percentile |
| Forte o superiore | 75° percentile (il quarto più alto) |
| Molto forte o superiore | 90° percentile |

Un muro la cui forza non è ancora valutata compare come *Non valutato*, e nessuna impostazione sopra **Qualsiasi muro** farà scattare un avviso su di esso.

### Filtro del rumore

| Filtro del rumore | Cosa fa |
| --- | --- |
| Reattivo | Preavviso più rapido. Avvisa mentre il prezzo si avvicina; rotture confermate da 3 chiusure. Più avvisi. |
| Bilanciato | Consigliato. Il prezzo deve raggiungere il muro; rotture confermate da 5 chiusure; pausa di 20 minuti. |
| Prudente | Meno avvisi. Il prezzo deve allontanarsi molto prima di un nuovo avviso; servono 10 chiusure per una rottura. |

Le distanze di ogni filtro si adattano alla velocità del mercato, così una mattina tranquilla e un pomeriggio veloce sono giudicati in modo equo.

### Tolleranza di contatto

Quanto deve avvicinarsi il prezzo perché il contatto conti, così anche un rifiuto a pochi centesimi dal muro fa scattare l'avviso. **Auto** segue il filtro del rumore, oppure puoi scegliere una tolleranza fissa, espressa in percentuale del muro. Più ampia avvisa prima e coglie più sfioramenti; più stretta aspetta un contatto vero. L'editor mostra cosa significa la tua impostazione sul muro di oggi: su un muro di SPX a 7,700, lo 0,05% vale circa 3,9 punti.

## Dove ti arrivano gli avvisi

In **Ricevi su**, scegline uno o più:

- **Nell'app** - la campanella nell'intestazione mostra i tuoi ultimi avvisi con il numero di quelli non letti, e compare un pop-up mentre ZeroGEX è aperto. Anche l'elenco **Avvisi recenti** nella pagina degli avvisi li conserva.
- **Email** - richiede un indirizzo email verificato. Gli avvisi dello stesso minuto arrivano in un'unica email.
- **Discord o Slack** - pubblica nel tuo canale, un messaggio per ogni gruppo di avvisi, con lo stesso testo dell'email. Collega prima il canale (vedi [Collegare Discord o Slack](/help/platform/wall-alerts#collegare-discord-o-slack)).
- **SMS** - indicato come *In arrivo*. Non si può ancora selezionare.

Le email degli avvisi e i messaggi su Discord o Slack sono in inglese, come tutte le email di ZeroGEX.

Le **Notifiche desktop** sono un interruttore a parte nella pagina degli avvisi, da attivare in ogni browser. Se sono attive, un avviso che arriva mentre ZeroGEX è aperto in una scheda in background compare anche come notifica di sistema. Funzionano solo mentre ZeroGEX è aperto in una scheda del browser; per gli avvisi quando è chiuso, usa l'email o Discord o Slack. Se il browser le blocca, consenti le notifiche per questo sito nelle sue impostazioni.

### Smettere di ricevere le email degli avvisi

Ogni email di avviso contiene il link **Stop wall-alert emails**. Dopo la conferma, l'email viene disattivata su tutti i tuoi avvisi sui muri; gli avvisi continuano nell'app e le altre email di ZeroGEX non cambiano. Il pulsante di disiscrizione del tuo programma di posta fa lo stesso. Per disattivare l'email su un solo avviso, modifica invece quell'avviso e togli la spunta da **Email**.

### Collegare Discord o Slack

1. Copia un indirizzo webhook per il canale. In Discord: Modifica canale → Integrazioni → Webhook → Nuovo webhook → Copia URL webhook. In Slack: crea un'app con gli Incoming Webhooks attivi, aggiungi un webhook al canale e copiane l'URL.
2. Incollalo in **Discord e Slack** nella pagina degli avvisi e fai clic su **Collega**. ZeroGEX invia un messaggio di prova al canale prima di salvarlo.
3. Su ogni avviso che vuoi pubblicare lì, seleziona **Discord o Slack** in **Ricevi su**.

Si può collegare un solo webhook alla volta: **Sostituisci** lo cambia, e **Invia prova** lo verifica quando vuoi. Se il webhook viene eliminato su Discord o Slack, le pubblicazioni si fermano e la pagina degli avvisi chiede un nuovo indirizzo.

## Cosa ti dice un avviso

Un avviso si apre con l'evento, per esempio *SPX: raggiunto il muro put a 7,800*, poi dice cosa ha fatto il prezzo: in un contatto, il prezzo e la sua distanza dal muro. Sotto compaiono la forza del muro (per esempio *Muro forte · 88° percentile rispetto agli ultimi 30 giorni a quest'ora*) e, quando serve, di quale test della giornata si tratta o, dopo una rottura, dove si trova ora il muro successivo.

In un contatto, quando il nostro campione di ricerca è abbastanza ampio, una riga **Storico** aggiunge quanto spesso i muri call o put di quel simbolo si sono rotti entro un tempo fissato dopo un test, di solito un'ora. È un tasso di base del simbolo, non una previsione per questo muro. [Quanto spesso si rompono davvero i gamma wall?](/education/how-often-do-gamma-walls-break) spiega quanto spesso i muri si rompono e quali fattori lo prevedevano e quali no.

Gli avvisi sono dati di mercato informativi, non consulenza finanziaria.

## Quando sono attivi gli avvisi

Gli avvisi sono attivi solo nella sessione regolare, dalle 9:30 alle 16:00 ET. Se il flusso dati è in ritardo, gli avvisi vengono sospesi invece di inviarne di obsoleti.

Un avviso impostato su **Ogni giorno** è attivo ogni giorno di borsa finché non lo metti in pausa o lo elimini. **Solo oggi** resta attivo fino alla chiusura di quella sessione, poi si disattiva da solo; riattivalo in qualsiasi giorno per usarlo di nuovo.

Ogni avviso in **I tuoi avvisi** ha un interruttore (**Attivo** o **In pausa**), più **Modifica** ed **Elimina**. Se il tuo piano scade, gli avvisi restano salvati e riprendono da soli quando il piano torna attivo.

## Gli avvisi sui muri tramite API (Pro)

Con Pro, il tuo codice può ricevere ogni avviso sui muri nel momento in cui scatta, con la tua chiave API e senza avvisi salvati: `GET /api/alerts/walls/stream` li invia come Server-Sent Events, e `GET /api/alerts/walls/events` li fornisce a pagine se preferisci interrogare. Vedi [Accesso API e chiavi](/help/platform/api-access#polling-vs-streaming).

## Vedi anche

- [Avvisi sui segnali](/help/platform/alerts)
- [Preferenze email](/help/platform/email-preferences)
- [Usare il Gamma Terminal](/help/platform/gamma-terminal)
- [Accesso API e chiavi (Pro)](/help/platform/api-access)
