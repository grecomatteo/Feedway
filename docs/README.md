# Documentazione

| Documento | A cosa serve | Quando si aggiorna |
|---|---|---|
| [Specifica](superpowers/specs/2026-10-15-feedway-design.md) | Cosa fa la piattaforma e come è fatta: la fonte di verità | A ogni decisione che cambia comportamento o architettura |
| [Hub per l'agenzia](superpowers/specs/2026-10-29-feedway-hub-agenzia.md) | Direzione dopo la 1.0: funzioni decise, proposte, rimandate e scartate, landing | A ogni decisione sull'hub; le versioni si fissano quando si scrive il piano |
| [Agenti e MCP](superpowers/specs/2026-11-25-agenti-mcp.md) | Proposta per usare Feedway da Claude, ChatGPT e altri agenti: server MCP, OAuth, strumenti, sicurezza, tappa | Finché è una proposta; approvata, entra nella specifica e nel piano della sua tappa |
| [Motivazioni account personale](superpowers/specs/2026-10-15-account-personale-proposta.md) | Perché Better Auth, confronto opzioni e costi, scelte GDPR | Non si aggiorna: integrata nella specifica v9 |
| [Piano generale](superpowers/plans/2026-10-15-00-piano-generale.md) | Le 12 tappe, interfacce tra tappe, regole comuni | A ogni tappa |
| Piani delle tappe (`superpowers/plans/2026-10-15-NN-*.md`) | Task eseguibili, file, firme, test | Il piano della tappa N+1 si scrive mentre si chiude la N, sul codice reale. A tappa chiusa resta come storico: non si rilegge |
| `design/` (alla radice) | Progetto grafico in Pencil, branding (`design/brand/`) e guida al design | Quando Matteo manda nuovo materiale (specifica §14.1) |
| [Stack](stack.md) | Ogni componente con le alternative valutate e lo stato delle versioni | A ogni cambio di componente e a ogni revisione periodica |
| [ADR](adr/README.md) | Decisioni architetturali con le alternative scartate | Una nuova scheda per ogni decisione importante |
| [Decisioni aperte](decisioni-aperte.md) | Le scelte che aspettano Matteo, con origine, opzioni e stato | A ogni PR che apre, cambia o chiude una scelta |
| [Dopo la 1.0](dopo-la-1.0.md) | Il lavoro rimandato e le proposte nate durante le tappe, con l'origine e perché sono dopo | Quando una scelta rimanda un lavoro, o un piano ne prende uno |
| [Revisione di sicurezza 1.0](sicurezza/revisione-1.0.md) | Ogni superficie provata prima della 1.0: come, esito, gravità, correzione | Alla prossima revisione di sicurezza completa |
| [Accessibilità](accessibilita.md) | Cosa è verificato di WCAG 2.2 AA, come, e cosa non lo è | Quando cambia una prova di accessibilità o si aggiunge un controllo |
| [Requisiti verificati](requisiti-verificati.md) | Ogni RNF e CS con la prova che lo dimostra e cosa resta alla prova reale | A ogni rilascio di tappa |
| [Flusso Git](flusso-git.md) | Rami, commit, PR, protezione di `main`, rilasci | Quando cambia il modo di lavorare |
| [Convenzioni](convenzioni.md) | Lingua, TypeScript, nomi, errori, tempo, database, interfaccia | Quando nasce una regola nuova |
| [Meta](platforms/meta.md) | Cosa dice la documentazione di Meta: versione, accessi, permessi, salute, errori, con fonte e data | A ogni cambio di versione della Graph API e dopo ogni prova su Meta vera |
| [Moduli](moduli.md) | Ricetta per aggiungere un modulo | Quando cambia la forma di un modulo |
| [CONTRIBUTING](../CONTRIBUTING.md) · [AGENTS](../AGENTS.md) · [SECURITY](../SECURITY.md) | Come si contribuisce, istruzioni per gli agenti, segnalazioni di sicurezza | Raramente |

## Documenti che nascono durante lo sviluppo

Si scrivono insieme al codice che descrivono, così non restano mai indietro:

| Documento | Tappa |
|---|---|
| `runbooks/installazione.md` | 1 |
| `runbooks/aggiornamento-e-rollback.md` | 1 |
| `runbooks/primo-accesso-e-nuova-agenzia.md` | 2 |
| [`runbooks/email-di-sistema.md`](runbooks/email-di-sistema.md) | 2 |
| [`privacy/registro-trattamenti.md`](privacy/registro-trattamenti.md); l'informativa è la pagina Privacy del pannello, generata dal codice | 2 |
| [`runbooks/rotazione-token-meta.md`](runbooks/rotazione-token-meta.md) | 3 |
| [`runbooks/meta-collegamento-account.md`](runbooks/meta-collegamento-account.md) | 3 |
| [`runbooks/media.md`](runbooks/media.md) | 4 |
| [`runbooks/agenti-mcp.md`](runbooks/agenti-mcp.md): servizio `mcp`, accesso degli agenti, controlli e `PUBLIC_URL` | 10 |
| [`runbooks/violazione-dati.md`](runbooks/violazione-dati.md) | 2 (anticipato) |
| [`runbooks/sito-pubblico.md`](runbooks/sito-pubblico.md): pubblicare il sito su Cloudflare e dare a Meta gli indirizzi dell'informativa | 10 (anticipato) |
| [`runbooks/backup-e-ripristino.md`](runbooks/backup-e-ripristino.md): backup, chiavi dei dati, rclone, prova mensile, ripristino anche su una VPS nuova, spazio sul disco | 11 |
| [`runbooks/rotazione-segreti.md`](runbooks/rotazione-segreti.md) · [`runbooks/prova-di-carico.md`](runbooks/prova-di-carico.md) | 11 |
| [`runbooks/incidenti.md`](runbooks/incidenti.md): avviso o sintomo, cosa vuol dire, primo controllo, runbook · [`runbooks/messa-in-produzione.md`](runbooks/messa-in-produzione.md): i controlli prima di usare Feedway con i clienti | 12 |
| [`runbooks/cancellazione-dati.md`](runbooks/cancellazione-dati.md): richiesta di cancellazione dei dati di un account collegato | 11 |
| `CHANGELOG.md` (alla radice) | Generato da release-please a ogni rilascio |
