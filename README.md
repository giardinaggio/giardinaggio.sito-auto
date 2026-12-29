# AutoTraPrivati

Sito per vendere auto tra privati: elenco "Auto in vendita", pagina "Vendi auto" con foto e video, scheda completa del veicolo a testo libero e chat tra compratore e venditore.

## File
| File | A cosa serve |
|---|---|
| `index.html` | pagine del sito |
| `style.css` | grafica |
| `app.js` | funzionamento |
| `config.js` | collegamento al database |
| `supabase.sql` | creazione del database |

## 1. Metterlo su GitHub
1. Su github.com crea un nuovo repository **pubblico**.
2. **Add file > Upload files**, trascina tutti i file (non lo zip) e premi **Commit changes**.
3. **Settings > Pages > Source: Deploy from a branch**, scegli `main` e `/ (root)`, poi **Save**.
4. Dopo qualche minuto il sito è su `https://TUONOME.github.io/NOMEREPO/`.

Così funziona in **modalità demo**: ognuno vede solo gli annunci salvati sul proprio dispositivo.

## 2. Annunci visibili a tutti (Supabase, gratis per iniziare)
GitHub Pages ospita solo le pagine, non può salvare gli annunci. Serve un database:
1. Crea un progetto su supabase.com.
2. **SQL Editor**: incolla `supabase.sql` e premi **Run**.
3. **Authentication > Sign In / Providers > Email**: disattiva **Confirm email**
   (per confermare le email serve configurare un tuo servizio SMTP).
4. Copia l'indirizzo del progetto e la chiave **anon / publishable** in `config.js`.
   Non usare mai la chiave `service_role` / `secret`.
5. Ricarica `config.js` su GitHub.

## Chat
Per scrivere serve un account. I messaggi si vedono nella pagina **Messaggi**; non ci sono notifiche.
In modalità demo la chat è solo una prova sul proprio dispositivo.

## Limiti del piano gratuito
- 1 GB totale per foto e video, massimo 50 MB per file.
- Il numero di foto per annuncio non è limitato dal sito, ma lo spazio sì.
- Il progetto va in pausa dopo una settimana senza attività.

## Prima di aprirlo al pubblico
- Gli annunci si pubblicano senza controllo: controllali e cancella quelli falsi da Supabase.
- Senza conferma email chiunque può registrarsi con un indirizzo inventato.
- Raccogli dati personali (telefono, targa, telaio): in Italia servono informativa privacy e
  condizioni d'uso (GDPR). Questo progetto non le include.
