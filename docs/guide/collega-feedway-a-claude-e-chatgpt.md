# Collega Feedway a Claude e ChatGPT

Con Feedway collegato, dalla chat puoi chiedere «cosa esce domani?», «programma questa foto per Forno Luce giovedì alle 18» o «carica questo calendario come piano editoriale». La chat usa gli strumenti di Feedway con il tuo ruolo e i permessi che scegli: ogni azione compare nel pannello con l'icona degli agenti e nel registro attività.

Questa è la guida completa. Nel pannello, in **Impostazioni → Agenti dell'agenzia → Collega una chat**, c'è la versione corta con l'indirizzo da copiare.

## Prima di cominciare

- **L'indirizzo pubblico.** Le chat chiamano Feedway dai loro server, quindi serve l'indirizzo pubblico del server MCP: finisce con `/mcp` e lo trovi in **Collega una chat** con il pulsante «Copia». Se lì c'è scritto «Manca l'indirizzo pubblico», chi gestisce il server deve impostare `PUBLIC_URL` (vedi la guida della VPS).
- **Gli agenti accesi.** L'Owner li accende in **Impostazioni → Agenti dell'agenzia → Regole dell'agenzia** e sceglie il permesso massimo e quanti post al giorno gli agenti possono programmare.
- **Un account della chat che ammette i connettori.** Claude: anche l'account gratuito ne ammette uno. ChatGPT: vedi sotto.
- **Tailscale acceso al primo collegamento.** La pagina dove accedi e scegli i permessi è quella del pannello, che sta dietro Tailscale. Sul computer o sul telefono da cui colleghi la chat tieni Tailscale acceso, altrimenti il browser dice «sito non raggiungibile». Serve di nuovo quando la chat chiede di ricollegarsi (dopo un mese senza usarla) o chiede un permesso in più. Il resto, cioè le chiamate della chat a Feedway, passa dall'indirizzo pubblico e non ha bisogno di Tailscale.

## Claude (web, computer e telefono)

1. Su [claude.ai](https://claude.ai) o nell'app di Claude per computer apri **Impostazioni → Plugin**, premi **Aggiungi** e scegli **Aggiungi connettore personalizzato**.
2. Come nome scrivi `Feedway`, come indirizzo incolla quello copiato dal pannello. Premi **Aggiungi**, poi **Connetti**.
3. Si apre la pagina di Feedway, sull'indirizzo del pannello (con Tailscale acceso): accedi, scegli l'agenzia e i permessi (vedi «Al primo collegamento») e premi **Collega**. Torni a Claude.
4. In una chat accendi Feedway dal menu **+**. Sul telefono il connettore aggiunto dal computer c'è già: non va aggiunto di nuovo. Compare da solo anche in Claude Code, se usi lo stesso account («claude.ai Feedway» in `claude mcp list`).

Dal menu **+** trovi anche i comandi pronti di Feedway: «Pianifica il mese di un cliente», «Carica un calendario come piano editoriale», «Cosa devo fare oggi», «Prepara i post della settimana».

**Le foto:** Claude non passa gli allegati della chat a un connettore. Chiedi «dammi un link per caricare le foto di Forno Luce»: Feedway crea un link valido 30 minuti che apri dal telefono o dal computer per scegliere i file. Oppure scegli le foto già nella libreria del cliente.

## Claude Code

**Con il plugin (consigliato).** Aggiunge il server e la skill «Feedway», che insegna a Claude Code come caricare le foto di una cartella, preparare un mese e quando chiedere conferma.

```sh
claude plugin marketplace add grecomatteo/feedway
claude plugin install feedway@feedway --config mcp_url=https://<indirizzo-pubblico>/mcp
```

Il repository è privato: il primo comando usa le credenziali Git del computer. Senza, da una copia del repository: `claude plugin marketplace add ./feedway`.

**Oppure solo il server:**

```sh
claude mcp add --transport http --scope user feedway https://<indirizzo-pubblico>/mcp
```

Poi, dentro Claude Code, scrivi `/mcp`, scegli **feedway** e accedi: si apre Feedway nel browser (con Tailscale acceso), dove scegli agenzia e permessi.

**Le foto:** Claude Code vede il disco. Chiedi «carica le foto della cartella `dicembre/forno-luce` nella libreria di Forno Luce»: per ogni file Feedway dà un indirizzo valido 15 minuti e Claude Code lo carica con `curl`. Va bene anche per video grandi.

## ChatGPT

> Provato con ChatGPT Plus nella prova della 0.16.0 (1 dicembre 2026): legge e scrive. I nomi dei menu possono cambiare.

1. Su [chatgpt.com](https://chatgpt.com) apri **Plugin**, premi **Aggiungi** e scegli **Aggiungi un server MCP personalizzato**.
2. Come nome scrivi `Feedway`, incolla l'indirizzo copiato dal pannello e scegli l'accesso **OAuth**. Spunta **Ho capito e voglio continuare** e premi **Crea come plugin**.
3. Premi **Connetti Feedway**. Si apre la pagina di Feedway, sull'indirizzo del pannello (con Tailscale acceso): accedi, scegli agenzia e permessi e premi **Collega**.
4. In una chat scegli Feedway dal menu **+**.

Non serve più la «modalità sviluppatore». Quando la chat crea una bozza non chiede niente; prima di programmare, spostare o eliminare ChatGPT chiede «Consentire a ChatGPT di usare Feedway?»: scegli **Consenti una volta** se va bene.

**I piani:** con **Plus** ChatGPT legge e scrive (provato). Gli altri piani non sono provati: se la chat rifiuta di creare una bozza o di programmare, fallo da Claude o dal pannello. Nei piani Business ed Enterprise il plugin lo crea un amministratore dello spazio di lavoro.

**Le anteprime:** ChatGPT mostra le sue schede al posto delle anteprime di Feedway; le informazioni sono le stesse, in testo.

**Le foto:** ChatGPT passa a Feedway le foto allegate alla chat.

## Script, n8n e Claude Code senza browser

Per un'automazione o per `claude -p` su un server, dove non si può aprire il browser, si usa un **token personale**:

1. In **Impostazioni → I miei agenti** premi **Nuovo token**, scegli agenzia, permessi e scadenza. Il token (`fwp_…`) si vede una volta sola: copialo in un posto sicuro.
2. Claude Code senza browser, con il token nella variabile `FEEDWAY_TOKEN`:

   ```sh
   claude mcp add --transport http --scope user feedway https://<indirizzo-pubblico>/mcp --header "Authorization: Bearer $FEEDWAY_TOKEN"
   ```

3. n8n e gli script usano l'API REST con l'intestazione `Authorization: Bearer <token>`. La descrizione dell'API è su `<indirizzo del pannello>/api/v1/openapi.json`. L'API REST si raggiunge solo dalla rete del pannello (Tailscale); da fuori, per esempio da Make, si usa `/mcp`.

Il token vale come la tua password per ciò che gli hai permesso: non va in file condivisi, in un commit o in una chat.

## Al primo collegamento

Si apre una pagina di Feedway, nello stile del pannello, sull'indirizzo del pannello: serve Tailscale acceso su quel dispositivo.

1. **Accedi** come sempre: password, verifica in due passaggi o passkey. Se hai già il pannello aperto da poco, questo passo si salta.
2. **Scegli l'agenzia**, se ne hai più d'una. Un collegamento lavora in una sola agenzia, con il tuo ruolo.
3. **Scegli i permessi.** Vedi il nome e il dominio dell'app che chiede l'accesso e cosa può fare, in parole semplici:
   - «Vedere calendario e clienti»: sempre;
   - «Creare bozze e caricare file»;
   - «Programmare, spostare e annullare post»;
   - «Pubblicare subito»: mai spuntato di base.

   Se l'app non è Claude, ChatGPT o un programma sul tuo computer, la pagina la chiama con il suo dominio e avvisa «Questa app non è Claude né ChatGPT»: collegala solo se sai cos'è.

   Puoi dare tutto o solo una parte, entro il massimo che l'Owner permette. Se poi alla chat serve di più, te lo chiede di nuovo.

   I permessi di un collegamento già fatto non si cambiano dal pannello: per darne di meno (o di più) scollegalo e collegalo di nuovo dalla chat, scegliendo quelli giusti.

## Cosa chiedere

- «Cosa esce domani?» · «Cosa c'è da sistemare?» · «Com'è andato il reel di ieri?»
- «Questa foto per Forno Luce, giovedì alle 18 su Instagram e Facebook.»
- «Fammi vedere dicembre di Forno Luce.»
- «Prepara i post della settimana prossima con queste 4 foto, sulle fasce libere.»
- «Carica questo calendario come piano editoriale di Forno Luce.»

Prima di programmare, spostare, annullare o eliminare, la chat ti mostra cosa farà e aspetta il tuo sì. Per più post insieme mostra un'anteprima con le righe pronte e quelle da sistemare; dopo la conferma, per pochi secondi, l'anteprima offre **Annulla**.

**Le anteprime in chat.** Nelle chat che le mostrano (Claude, ChatGPT) Feedway disegna dentro la conversazione il post come uscirà, il calendario del mese e la tabella della programmazione in blocco, con i pulsanti «Programma», «Apri in Feedway» e «Modifica». «Programma» chiede conferma dentro l'anteprima e usa le stesse regole della chat. Dove le anteprime non si vedono (Claude Code), le stesse informazioni arrivano come testo e miniature.

## Togliere un collegamento

- Nel pannello: **Impostazioni → Agenti dell'agenzia** (l'Owner e l'Admin vedono quelli di tutti) o **Impostazioni → I miei agenti**, poi **Scollega**. La chat smette subito di funzionare; per usarla di nuovo si ricollega da capo.
- Un collegamento si chiude da solo quando cambi la password, premi «Esci da tutti i dispositivi», scatta un blocco di sicurezza, vieni tolto dall'agenzia o l'Owner spegne gli agenti o abbassa il permesso massimo sotto quelli del collegamento.

## Se non funziona

| Cosa vedi | Cosa fare |
|---|---|
| «Sito non raggiungibile» quando si apre la pagina di Feedway | Accendi Tailscale su quel dispositivo e riprova dalla chat: la pagina del consenso sta sul pannello |
| La chat non riesce ad aggiungere il connettore | Controlla di aver copiato l'indirizzo intero, con `/mcp` alla fine, e che sia l'indirizzo pubblico, non quello del pannello |
| «Gli agenti sono spenti» o «Gli agenti non sono ancora attivi» | L'Owner li accende in Regole dell'agenzia; chi gestisce il server imposta `PUBLIC_URL` |
| La chat dice che manca un permesso | Scollega e collega di nuovo scegliendo di più, entro il massimo dell'agenzia. Con un token personale: creane uno nuovo |
| Dopo un cambio di password la chat non risponde | È normale: collegala di nuovo |
| «Troppe richieste» | Aspetta un minuto: ogni collegamento ha un limite di letture e scritture al minuto |
| Il post resta in bozza | Un controllo di Meta o di Feedway lo blocca: la chat dice quale; si sistema dalla chat o nel pannello |
