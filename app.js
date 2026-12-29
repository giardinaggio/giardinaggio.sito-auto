const { SUPABASE_URL, SUPABASE_ANON_KEY } = window.CONFIG;
const ONLINE = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
const MAX_MB = 50; // limite per file del piano gratuito Supabase
const $ = (s) => document.querySelector(s);

/* Crea elementi senza innerHTML: i testi degli utenti non possono iniettare codice */
function el(tag, props = {}, ...figli) {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...figli);
  return e;
}

/* ---------- ARCHIVIO DEMO (IndexedDB, solo su questo dispositivo) ---------- */
function archivioDemo() {
  const apri = () => new Promise((ok, ko) => {
    const r = indexedDB.open("autotraprivati", 2);
    r.onupgradeneeded = () => {
      for (const nome of ["annunci", "chat", "messaggi"])
        if (!r.result.objectStoreNames.contains(nome)) r.result.createObjectStore(nome, { keyPath: "id" });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => ko(r.error);
  });
  const esegui = async (modo, op, nome = "annunci") => {
    const db = await apri();
    return new Promise((ok, ko) => {
      const t = db.transaction(nome, modo);
      const r = op(t.objectStore(nome));
      t.oncomplete = () => ok(r.result);
      t.onerror = t.onabort = () => ko(t.error);
    });
  };
  const cache = new Map(); // un solo URL per ogni file
  const conUrl = (a) => a && ({
    ...a,
    mio: true,
    media: a.media.map((m, i) => {
      const k = a.id + ":" + i;
      if (!cache.has(k)) cache.set(k, URL.createObjectURL(m.file));
      return { tipo: m.tipo, url: cache.get(k) };
    })
  });
  return {
    async utente() { return { id: "demo" }; },
    async apriChat(a, nome) {
      const id = a.id;
      await esegui("readwrite", (s) => s.put({ id, titolo: a.dati.macchina, nome_compratore: nome, creato: Date.now() }), "chat");
      return id;
    },
    async listaChat() { return esegui("readonly", (s) => s.getAll(), "chat"); },
    async chat(id) { return esegui("readonly", (s) => s.get(id), "chat"); },
    async messaggi(id) {
      const tutti = await esegui("readonly", (s) => s.getAll(), "messaggi");
      return tutti.filter((m) => m.chat_id === id).sort((a, b) => a.creato - b.creato);
    },
    async invia(chat_id, testo) {
      await esegui("readwrite", (s) => s.put({ id: crypto.randomUUID(), chat_id, testo, mittente: "demo", creato: Date.now() }), "messaggi");
    },
    ascolta() { return () => {}; },
    async lista() {
      const tutti = await esegui("readonly", (s) => s.getAll());
      return tutti.sort((a, b) => b.creato - a.creato).map(conUrl);
    },
    async uno(id) { return conUrl(await esegui("readonly", (s) => s.get(id))); },
    async pubblica(dati, privati, files) {
      const id = crypto.randomUUID();
      const media = files.map((f) => ({ tipo: tipoDi(f), file: f }));
      await esegui("readwrite", (s) => s.put({ id, creato: Date.now(), dati, privati, media }));
      return id;
    },
    async privati(a) { return a.privati; },
    async elimina(a) { await esegui("readwrite", (s) => s.delete(a.id)); }
  };
}

/* ---------- ARCHIVIO ONLINE (Supabase) ---------- */
async function archivioOnline() {
  const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm");
  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const check = ({ data, error }) => { if (error) throw error; return data; };
  const utente = async () => (await sb.auth.getSession()).data.session?.user ?? null;
  const prepara = async (r) => r && ({
    ...r,
    mio: (await utente())?.id === r.user_id,
    media: r.media.map((m) => ({ ...m, url: sb.storage.from("media").getPublicUrl(m.path).data.publicUrl }))
  });
  return {
    utente,
    async apriChat(a, nome) {
      const user = await utente();
      const cerca = async () => check(await sb.from("chat").select("id")
        .eq("annuncio_id", a.id).eq("compratore", user.id).maybeSingle());
      const gia = await cerca();
      if (gia) return gia.id;
      check(await sb.from("chat").insert({ annuncio_id: a.id, compratore: user.id,
        venditore: a.user_id, titolo: a.dati.macchina, nome_compratore: nome }));
      return (await cerca()).id;
    },
    // Le regole del database mostrano a ciascuno solo le proprie chat
    async listaChat() { return check(await sb.from("chat").select("*").order("creato", { ascending: false })); },
    async chat(id) { return check(await sb.from("chat").select("*").eq("id", id).maybeSingle()); },
    async messaggi(id) { return check(await sb.from("messaggi").select("*").eq("chat_id", id).order("creato")); },
    async invia(chat_id, testo) { check(await sb.from("messaggi").insert({ chat_id, testo })); },
    ascolta(id, aggiorna) {
      const canale = sb.channel("chat-" + id)
        .on("postgres_changes", { event: "INSERT", schema: "public", table: "messaggi", filter: "chat_id=eq." + id }, aggiorna)
        .subscribe();
      return () => sb.removeChannel(canale);
    },
    async entra(email, password, nuovo) {
      const cred = { email, password };
      check(await (nuovo ? sb.auth.signUp(cred) : sb.auth.signInWithPassword(cred)));
    },
    async lista() {
      const righe = check(await sb.from("annunci").select("*").order("creato", { ascending: false }));
      return Promise.all(righe.map(prepara));
    },
    async uno(id) {
      return prepara(check(await sb.from("annunci").select("*").eq("id", id).maybeSingle()));
    },
    async pubblica(dati, privati, files, avanzamento) {
      const user = await utente();
      if (!user) throw new Error("Devi prima accedere.");
      const id = crypto.randomUUID();
      const media = [];
      try {
        for (const [i, f] of files.entries()) {
          avanzamento(`Carico ${i + 1} di ${files.length}…`);
          const ext = (f.name.split(".").pop() || "bin").toLowerCase().replace(/[^a-z0-9]/g, "");
          const path = `${user.id}/${id}/${i}.${ext}`;
          check(await sb.storage.from("media").upload(path, f, { contentType: f.type }));
          media.push({ tipo: tipoDi(f), path });
        }
        check(await sb.from("annunci").insert({ id, user_id: user.id, dati, media }));
        check(await sb.from("annunci_privati").insert({ annuncio_id: id, ...privati }));
      } catch (e) {
        // Se qualcosa va storto non lasciamo annunci o file a metà
        await sb.from("annunci").delete().eq("id", id);
        if (media.length) await sb.storage.from("media").remove(media.map((m) => m.path));
        throw e;
      }
      return id;
    },
    async privati(a) {
      return check(await sb.from("annunci_privati").select("targa, telaio").eq("annuncio_id", a.id).maybeSingle());
    },
    async elimina(a) {
      check(await sb.storage.from("media").remove(a.media.map((m) => m.path)));
      check(await sb.from("annunci").delete().eq("id", a.id));
    }
  };
}

/* ---------- FOTO E VIDEO ---------- */
const tipoDi = (f) => (f.type.startsWith("video") ? "video" : "foto");
let scelti = []; // { file, url }

// Riduce le foto a max 1920px: caricamento più veloce e meno spazio occupato
async function comprimi(file) {
  try {
    const img = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, 1920 / Math.max(img.width, img.height));
    const c = el("canvas", { width: Math.round(img.width * k), height: Math.round(img.height * k) });
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const blob = await new Promise((ok) => c.toBlob(ok, "image/jpeg", 0.82));
    return blob ? new File([blob], "foto.jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

async function aggiungi(input) {
  const troppoGrandi = [];
  for (let f of [...input.files]) {
    if (tipoDi(f) === "foto") f = await comprimi(f);
    if (f.size > MAX_MB * 1024 * 1024) { troppoGrandi.push(f.name); continue; }
    scelti.push({ file: f, url: URL.createObjectURL(f) });
  }
  input.value = "";
  if (troppoGrandi.length) alert(`File oltre ${MAX_MB} MB non aggiunti: ${troppoGrandi.join(", ")}`);
  disegnaAnteprime();
}

function elementoMedia(m, controlli = true) {
  return m.tipo === "video"
    ? el("video", { src: m.url + "#t=0.1", controls: controlli, preload: "metadata", playsInline: true, muted: !controlli })
    : el("img", { src: m.url, alt: "Foto dell'auto", loading: "lazy" });
}

function disegnaAnteprime() {
  $("#anteprime").replaceChildren(...scelti.map((s, i) => el("figure", {},
    elementoMedia({ tipo: tipoDi(s.file), url: s.url }),
    el("button", {
      type: "button", textContent: "✕", ariaLabel: "Rimuovi",
      onclick: () => { URL.revokeObjectURL(s.url); scelti.splice(i, 1); disegnaAnteprime(); }
    })
  )));
  // La scheda da compilare compare dopo la prima foto o video
  $("#form-annuncio").hidden = scelti.length === 0;
}

/* ---------- PAGINE ---------- */
let store;
let annunci = [];
// Aggiunge € solo se il venditore ha scritto soltanto un numero
const prezzo = (p) => (/^[\d.,\s]+$/.test(p) ? p + " €" : String(p));

function disegnaLista() {
  const parole = $("#f-testo").value.toLowerCase().split(/\s+/).filter(Boolean);
  const trovati = annunci.filter(({ dati }) => {
    const tutto = Object.values(dati).join(" ").toLowerCase();
    return parole.every((p) => tutto.includes(p));
  });
  const cards = trovati.map((a) => el("a", { className: "card", href: "#/auto/" + a.id },
    elementoMedia(a.media.find((m) => m.tipo === "foto") || a.media[0], false),
    el("div", {},
      el("h3", { textContent: a.dati.macchina }),
      el("p", { className: "prezzo", textContent: prezzo(a.dati.prezzo) }),
      el("p", { textContent: [a.dati.km, a.dati.alimentazione, a.dati.citta].join(" · ") })
    )));
  $("#lista").replaceChildren(...(cards.length ? cards
    : [el("p", { textContent: annunci.length ? "Nessuna auto trovata." : "Ancora nessuna auto in vendita. Pubblica la prima!" })]));
}

async function disegnaDettaglio(id) {
  const box = $("#pagina-dettaglio");
  box.replaceChildren(el("p", { textContent: "Carico…" }));
  const a = await store.uno(id);
  if (!a) return box.replaceChildren(el("p", { textContent: "Annuncio non trovato." }));
  const d = a.dati;
  const privati = a.mio ? await store.privati(a) : null;
  const righe = [
    ["Da quanti proprietari viene", d.proprietari],
    ["Chilometri", d.km],
    ["Alimentazione", d.alimentazione],
    ["Cambio", d.cambio],
    ["Idonea neopatentati", d.neopatentati],
    ["Ultima revisione", d.revisione],
    ["Scadenza bollo", d.bollo],
    ["Scadenza assicurazione", d.assicurazione],
    ["Fermi amministrativi", d.fermo],
    ["Targa e telaio", privati ? `${privati.targa} · ${privati.telaio} (li vedi solo tu)` : "Da chiedere al venditore in chat"],
    ["Cronologia tagliandi", d.tagliandi],
    ["Lavori importanti già eseguiti", d.lavori],
    ["Difetti piccoli", d.difetti],
    ["Pagamenti accettati", d.pagamenti]
  ];
  box.replaceChildren(
    el("p", {}, el("a", { href: "#/", textContent: "← Tutte le auto" })),
    el("h1", { textContent: d.macchina }),
    el("p", { className: "prezzo", textContent: `${prezzo(d.prezzo)} · ${d.citta}` }),
    el("div", { className: "galleria" }, ...a.media.map((m) => elementoMedia(m))),
    el("dl", {}, ...righe.map(([t, v]) => el("div", {}, el("dt", { textContent: t }), el("dd", { textContent: v })))),
    el("p", { textContent: `Venditore: ${d.venditore}${d.telefono ? " · Telefono: " + d.telefono : ""}` })
  );
  if (!a.mio || !ONLINE) box.append(el("p", {},
    el("a", { className: "bottone", href: "#/contatta/" + a.id, textContent: "💬 Scrivi al venditore" })));
  if (a.mio) box.append(el("button", {
    className: "pericolo", textContent: "Elimina annuncio (venduta)",
    onclick: async () => {
      if (!confirm("Eliminare definitivamente l'annuncio?")) return;
      try { await store.elimina(a); location.hash = "#/"; }
      catch (e) { alert("Errore: " + e.message); }
    }
  }));
}

let chiudiAscolto = () => {};
let chatAperta = null;

async function disegnaMessaggi() {
  const id = chatAperta;
  const [righe, io] = [await store.messaggi(id), await store.utente()];
  if (id !== chatAperta) return; // nel frattempo l'utente ha cambiato pagina
  $("#messaggi").replaceChildren(...righe.map((m) => el("div", { className: m.mittente === io.id ? "msg mio" : "msg" },
    el("p", { textContent: m.testo }),
    el("small", { textContent: new Date(m.creato).toLocaleString("it-IT", { dateStyle: "short", timeStyle: "short" }) }))));
  $("#messaggi").scrollTop = $("#messaggi").scrollHeight;
}

async function naviga() {
  const [, rotta = "", id] = location.hash.split("/");
  const pagina = { auto: "dettaglio", vendi: "vendi", messaggi: "messaggi", contatta: "contatta", chat: "chat" }[rotta] || "auto";
  chiudiAscolto();
  chiudiAscolto = () => {};
  chatAperta = null;
  const mostra = (p) => {
    for (const s of ["auto", "dettaglio", "vendi", "messaggi", "contatta", "chat"]) $("#pagina-" + s).hidden = s !== p;
  };
  const attivo = pagina === "vendi" ? "vendi" : ["messaggi", "chat", "contatta"].includes(pagina) ? "messaggi" : "auto";
  for (const n of ["auto", "vendi", "messaggi"]) $("#nav-" + n).classList.toggle("attivo", n === attivo);
  window.scrollTo(0, 0);
  try {
    const serveAccesso = !["auto", "dettaglio"].includes(pagina) && !(await store.utente());
    $("#accesso").hidden = !serveAccesso;
    if (serveAccesso) return mostra(null);
    mostra(pagina);

    if (pagina === "auto") { annunci = await store.lista(); disegnaLista(); }
    if (pagina === "dettaglio") await disegnaDettaglio(id);
    if (pagina === "messaggi") {
      const [chats, io] = [await store.listaChat(), await store.utente()];
      $("#lista-chat").replaceChildren(...(chats.length ? chats.map((c) => el("a", {
        className: "riga-chat", href: "#/chat/" + c.id,
        textContent: c.venditore === io.id ? `${c.titolo}: ${c.nome_compratore} ti ha contattato` : `${c.titolo}: chat con il venditore`
      })) : [el("p", { textContent: "Ancora nessun messaggio." })]));
    }
    if (pagina === "contatta") {
      const a = await store.uno(id);
      if (!a || (a.mio && ONLINE)) return (location.hash = "#/messaggi");
      $("#contatta-titolo").textContent = "Scrivi al venditore: " + a.dati.macchina;
      $("#form-contatta").onsubmit = async (e) => {
        e.preventDefault();
        const f = new FormData(e.target), bottone = e.submitter;
        bottone.disabled = true;
        try {
          const chatId = await store.apriChat(a, f.get("nome").trim());
          await store.invia(chatId, f.get("testo").trim());
          e.target.reset();
          location.hash = "#/chat/" + chatId;
        } catch (err) { alert("Messaggio non inviato: " + err.message); }
        finally { bottone.disabled = false; }
      };
    }
    if (pagina === "chat") {
      const c = await store.chat(id);
      if (!c) return (location.hash = "#/messaggi");
      chatAperta = id;
      $("#chat-titolo").textContent = c.titolo;
      chiudiAscolto = store.ascolta(id, () => disegnaMessaggi().catch(console.error));
      await disegnaMessaggi();
    }
  } catch (e) {
    console.error(e);
    alert("Errore di collegamento: " + e.message);
  }
}

/* ---------- EVENTI ---------- */
$("#in-foto").onchange = (e) => aggiungi(e.target);
$("#in-video").onchange = (e) => aggiungi(e.target);
$("#f-testo").oninput = disegnaLista;

$("#form-chat").onsubmit = async (e) => {
  e.preventDefault();
  const campo = e.target.elements.testo, testo = campo.value.trim();
  if (!testo || !chatAperta) return;
  try {
    await store.invia(chatAperta, testo);
    campo.value = "";
    await disegnaMessaggi();
  } catch (err) { alert("Messaggio non inviato: " + err.message); }
};

$("#form-accesso").onsubmit = async (e) => {
  e.preventDefault();
  const f = new FormData(e.target);
  try {
    await store.entra(f.get("email"), f.get("password"), e.submitter?.value === "registra");
    naviga();
  } catch (err) {
    alert("Accesso non riuscito: " + err.message);
  }
};

$("#form-annuncio").onsubmit = async (e) => {
  e.preventDefault();
  const form = e.target, f = new FormData(form);
  const dati = Object.fromEntries([...f].map(([k, v]) => [k, v.trim()]));
  const privati = { targa: dati.targa.toUpperCase(), telaio: dati.telaio.toUpperCase() };
  delete dati.targa;
  delete dati.telaio;

  const errore = $("#errore"), bottone = $("#pubblica");
  errore.textContent = "";

  bottone.disabled = true;
  try {
    const id = await store.pubblica(dati, privati, scelti.map((s) => s.file),
      (t) => (bottone.textContent = t));
    scelti.forEach((s) => URL.revokeObjectURL(s.url));
    scelti = [];
    form.reset();
    disegnaAnteprime();
    location.hash = "#/auto/" + id;
  } catch (err) {
    errore.textContent = "Pubblicazione non riuscita: " + err.message;
  } finally {
    bottone.disabled = false;
    bottone.textContent = "Metti in vendita";
  }
};

/* ---------- AVVIO ---------- */
try {
  store = ONLINE ? await archivioOnline() : archivioDemo();
  $("#demo").hidden = ONLINE;
  window.addEventListener("hashchange", naviga);
  naviga();
} catch (e) {
  console.error(e);
  alert("Impossibile avviare il sito: " + e.message);
}
