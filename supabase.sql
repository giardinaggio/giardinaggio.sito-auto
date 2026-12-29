-- Copia tutto in Supabase > SQL Editor > Run (una volta sola)

create table public.annunci (
  id uuid primary key,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  creato timestamptz not null default now(),
  dati jsonb not null,
  media jsonb not null check (jsonb_typeof(media) = 'array' and jsonb_array_length(media) > 0)
);

-- Targa e telaio stanno in una tabella separata: li legge solo il venditore
create table public.annunci_privati (
  annuncio_id uuid primary key references public.annunci(id) on delete cascade,
  targa text not null,
  telaio text not null
);

alter table public.annunci enable row level security;
alter table public.annunci_privati enable row level security;

grant select on public.annunci to anon, authenticated;
grant insert, delete on public.annunci to authenticated;
grant select, insert on public.annunci_privati to authenticated;

create policy "tutti leggono" on public.annunci for select using (true);
create policy "pubblico i miei" on public.annunci for insert to authenticated
  with check (user_id = auth.uid());
create policy "elimino i miei" on public.annunci for delete to authenticated
  using (user_id = auth.uid());

create policy "leggo i miei dati privati" on public.annunci_privati for select to authenticated
  using (exists (select 1 from public.annunci a where a.id = annuncio_id and a.user_id = auth.uid()));
create policy "salvo i miei dati privati" on public.annunci_privati for insert to authenticated
  with check (exists (select 1 from public.annunci a where a.id = annuncio_id and a.user_id = auth.uid()));

-- Spazio per foto e video (50 MB per file)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('media', 'media', true, 52428800, array['image/*', 'video/*']);

create policy "carico nella mia cartella" on storage.objects for insert to authenticated
  with check (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "vedo i miei file" on storage.objects for select to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "elimino i miei file" on storage.objects for delete to authenticated
  using (bucket_id = 'media' and (storage.foldername(name))[1] = auth.uid()::text);

-- CHAT tra compratore e venditore
create table public.chat (
  id uuid primary key default gen_random_uuid(),
  annuncio_id uuid not null references public.annunci(id) on delete cascade,
  compratore uuid not null references auth.users(id) on delete cascade,
  venditore uuid not null references auth.users(id) on delete cascade,
  titolo text not null check (char_length(titolo) <= 300),
  nome_compratore text not null check (char_length(nome_compratore) between 1 and 60),
  creato timestamptz not null default now(),
  unique (annuncio_id, compratore),
  check (compratore <> venditore)
);
create table public.messaggi (
  id bigint generated always as identity primary key,
  chat_id uuid not null references public.chat(id) on delete cascade,
  mittente uuid not null default auth.uid() references auth.users(id) on delete cascade,
  testo text not null check (char_length(testo) between 1 and 2000),
  creato timestamptz not null default now()
);
alter table public.chat enable row level security;
alter table public.messaggi enable row level security;
grant select, insert on public.chat, public.messaggi to authenticated;

create policy "vedo le mie chat" on public.chat for select to authenticated
  using (auth.uid() in (compratore, venditore));
create policy "contatto il venditore" on public.chat for insert to authenticated
  with check (compratore = auth.uid() and venditore =
    (select a.user_id from public.annunci a where a.id = annuncio_id));
create policy "leggo i messaggi delle mie chat" on public.messaggi for select to authenticated
  using (exists (select 1 from public.chat c where c.id = chat_id and auth.uid() in (c.compratore, c.venditore)));
create policy "scrivo nelle mie chat" on public.messaggi for insert to authenticated
  with check (mittente = auth.uid() and exists (select 1 from public.chat c
    where c.id = chat_id and auth.uid() in (c.compratore, c.venditore)));

-- Messaggi in tempo reale
alter publication supabase_realtime add table public.messaggi;
