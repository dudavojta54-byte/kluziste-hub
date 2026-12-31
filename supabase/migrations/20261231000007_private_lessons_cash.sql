-- =====================================================================
-- Individuální lekce na poptávku + hotovost vybraná instruktorem
--  1) správce vloží poptávku z e-mailu, instruktoři dostanou oznámení
--  2) instruktor si poptávku vezme a nabídne klientovi konkrétní termíny
--  3) klient přes odkaz potvrdí termín => lekce se sama zapíše do rozvrhu
--  4) po lekci instruktor zadá platbu; hotovost se odečte z výplaty
-- =====================================================================

-- ---------------------------------------------------------------------
-- 1) Tabulky
-- ---------------------------------------------------------------------
create table public.private_requests (
  id uuid primary key default gen_random_uuid(),
  token uuid not null unique default gen_random_uuid(),   -- odkaz pro klienta
  client_name text not null check (length(trim(client_name)) between 2 and 120),
  client_email text,
  client_phone text,
  persons int not null default 1 check (persons between 1 and 10),
  price numeric(10, 2) not null default 0 check (price >= 0),
  duration_minutes int not null default 60 check (duration_minutes between 20 and 240),
  location_id uuid not null references public.locations (id),
  time_note text,          -- kdy se klientovi hodí (vidí instruktoři)
  note text,               -- věk, úroveň… (vidí instruktoři)
  original_text text,      -- původní e-mail (vidí jen správce a koordinátor)
  client_message text,     -- poslední vzkaz klienta k nabídce
  status text not null default 'new' check (status in ('new', 'offered', 'confirmed', 'cancelled')),
  instructor_id uuid references public.profiles (id),
  offer_note text,
  offered_at timestamptz,
  client_emailed_at timestamptz,
  confirmed_at timestamptz,
  occurrence_id uuid references public.lesson_occurrences (id) on delete set null,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index private_requests_status_idx on public.private_requests (status, created_at);
create index private_requests_occurrence_idx on public.private_requests (occurrence_id);

create table public.private_request_times (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.private_requests (id) on delete cascade,
  source text not null check (source in ('client', 'instructor')),
  starts_at timestamptz not null,
  unique (request_id, source, starts_at)
);

create table public.cash_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  period date not null,
  kind text not null check (kind in ('payment', 'handover')),
  method text check (method in ('cash', 'transfer', 'unpaid')),
  amount numeric(10, 2) not null check (amount >= 0),
  occurrence_id uuid references public.lesson_occurrences (id) on delete cascade,
  entry_date date not null,
  note text,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (occurrence_id, user_id),
  check ((kind = 'payment') = (occurrence_id is not null and method is not null))
);
create index cash_entries_user_idx on public.cash_entries (user_id, period);

alter table public.private_requests enable row level security;
alter table public.private_request_times enable row level security;
alter table public.cash_entries enable row level security;

-- kontakty klientů: přímo jen správce a koordinátor, instruktor přes funkce níže
create policy private_requests_staff on public.private_requests for select to authenticated using (public.is_staff());
create policy private_request_times_staff on public.private_request_times for select to authenticated using (public.is_staff());
create policy cash_entries_select on public.cash_entries for select to authenticated
  using ((user_id = auth.uid() and public.current_user_active()) or public.is_admin());

revoke all on public.private_requests, public.private_request_times, public.cash_entries from anon, authenticated;
grant select on public.private_requests, public.private_request_times, public.cash_entries to authenticated;
grant all on public.private_requests, public.private_request_times, public.cash_entries to service_role;

create trigger cash_entries_audit after insert or update or delete on public.cash_entries
  for each row execute function public.audit_trigger();

-- ---------------------------------------------------------------------
-- 2) Poptávky – správce
-- ---------------------------------------------------------------------
create or replace function public._fmt_day(ts timestamptz)
returns text language sql stable set search_path = public, pg_temp as $$
  select (array['po', 'út', 'st', 'čt', 'pá', 'so', 'ne'])[extract(isodow from ts at time zone 'Europe/Prague')::int]
    || ' ' || to_char(ts at time zone 'Europe/Prague', 'FMDD. FMMM. HH24:MI');
$$;

create or replace function public._notify_instructors(p_type text, p_title text, p_body text, p_link text)
returns void language sql security definer set search_path = public, pg_temp as $$
  insert into public.notifications (user_id, type, title, body, link)
  select p.id, p_type, p_title, p_body, p_link from public.profiles p
  where p.is_active and exists (select 1 from public.user_roles r where r.user_id = p.id and r.role = 'instructor');
$$;

create or replace function public.create_private_request(p jsonb)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.require_staff();
  v_loc public.locations;
  v_id uuid;
  v_email text := lower(nullif(trim(p ->> 'client_email'), ''));
  v_phone text := nullif(trim(p ->> 'client_phone'), '');
begin
  if length(trim(coalesce(p ->> 'client_name', ''))) < 2 then raise exception 'Zadejte jméno klienta.'; end if;
  if v_email is null and v_phone is null then raise exception 'Zadejte e-mail nebo telefon klienta.'; end if;
  if v_email is not null and v_email !~ '^[^@\s,;<>]+@[^@\s,;<>]+\.[^@\s,;<>]+$' then raise exception 'E-mail klienta není platný.'; end if;
  select * into v_loc from public.locations where id = (p ->> 'location_id')::uuid and is_active;
  if not found then raise exception 'Vyberte kluziště.'; end if;

  insert into public.private_requests (client_name, client_email, client_phone, persons, price, duration_minutes,
    location_id, time_note, note, original_text, created_by)
  values (trim(p ->> 'client_name'), v_email, v_phone, coalesce((p ->> 'persons')::int, 1),
    coalesce((p ->> 'price')::numeric, 0), coalesce((p ->> 'duration_minutes')::int, 60), v_loc.id,
    nullif(trim(p ->> 'time_note'), ''), nullif(trim(p ->> 'note'), ''), nullif(trim(p ->> 'original_text'), ''), v_uid)
  returning id into v_id;

  insert into public.private_request_times (request_id, source, starts_at)
  select distinct v_id, 'client', t::timestamptz
  from jsonb_array_elements_text(coalesce(p -> 'times', '[]')) t
  where t::timestamptz > now();

  perform public._notify_instructors('private_new', 'Nová individuální lekce: ' || v_loc.name,
    coalesce((select 'Klientovi se hodí: ' || string_agg(public._fmt_day(starts_at), ', ' order by starts_at)
                from public.private_request_times where request_id = v_id),
             'Klientovi se hodí: ' || (select time_note from public.private_requests where id = v_id),
             'Nabídni klientovi termín, který ti vyhovuje.')
      || '. Kdo ji vezme první, ten ji učí.', '/individualni');
  return v_id;
end $$;

-- Seznam: správce vidí vše; instruktor volné poptávky BEZ kontaktu a své i s kontaktem
create or replace function public.private_requests_overview()
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.require_active();
  v_staff boolean := public.is_staff();
begin
  return coalesce((
    select jsonb_agg(x order by x.created_at desc) from (
      select r.id, r.status, r.persons, r.price, r.duration_minutes, r.time_note, r.note, r.client_message,
        r.offer_note, r.offered_at, r.confirmed_at, r.created_at, r.occurrence_id,
        l.name as location, a.trainer_id as instructor_id,
        (select trim(first_name || ' ' || last_name) from public.profiles where id = a.trainer_id) as instructor_name,
        o.starts_at, o.ends_at, o.status as occurrence_status,
        a.trainer_id = v_uid as is_mine,
        case when v_staff or a.trainer_id = v_uid then r.client_name end as client_name,
        case when v_staff or a.trainer_id = v_uid then r.client_phone end as client_phone,
        case when v_staff or a.trainer_id = v_uid then r.client_email end as client_email,
        case when v_staff then r.token end as token,
        case when v_staff then r.original_text end as original_text,
        r.client_emailed_at,
        coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'starts_at', t.starts_at,
            'busy', exists (select 1 from public.instructor_assignments ia where ia.user_id = v_uid and ia.status = 'active'
              and ia.during && tstzrange(t.starts_at, t.starts_at + make_interval(mins => r.duration_minutes)))) order by t.starts_at)
          from public.private_request_times t where t.request_id = r.id and t.source = 'client' and t.starts_at > now()), '[]') as client_times,
        coalesce((select jsonb_agg(jsonb_build_object('id', t.id, 'starts_at', t.starts_at) order by t.starts_at)
          from public.private_request_times t where t.request_id = r.id and t.source = 'instructor'), '[]') as offered_times
      from public.private_requests r
      join public.locations l on l.id = r.location_id
      left join public.lesson_occurrences o on o.id = r.occurrence_id
      cross join lateral (
        select case when r.status = 'offered' then r.instructor_id
          when r.status = 'confirmed' then (select ia.user_id from public.instructor_assignments ia
            where ia.occurrence_id = r.occurrence_id and ia.status = 'active' order by ia.created_at limit 1) end as trainer_id
      ) a
      where v_staff or r.status = 'new' or a.trainer_id = v_uid
      order by r.created_at desc
      limit 300
    ) x), '[]'::jsonb);
end $$;

-- ---------------------------------------------------------------------
-- 3) Instruktor si poptávku vezme a nabídne termíny
-- ---------------------------------------------------------------------
create or replace function public.offer_private_times(p_request uuid, p_times timestamptz[], p_note text default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.require_active();
  r public.private_requests;
  t timestamptz;
  v_name text;
begin
  if not exists (select 1 from public.user_roles where user_id = v_uid and role = 'instructor') then
    raise exception 'Termín může nabídnout jen instruktor.';
  end if;
  select * into r from public.private_requests where id = p_request for update;
  if not found then raise exception 'Poptávka neexistuje.'; end if;
  if r.status <> 'new' then raise exception 'Tuto poptávku už si vzal jiný instruktor.'; end if;
  if coalesce(array_length(p_times, 1), 0) not between 1 and 5 then raise exception 'Nabídněte 1 až 5 termínů.'; end if;

  foreach t in array p_times loop
    if t is null or t <= now() then raise exception 'Termín musí být v budoucnosti.'; end if;
    if exists (select 1 from public.instructor_assignments a where a.user_id = v_uid and a.status = 'active'
        and a.during && tstzrange(t, t + make_interval(mins => r.duration_minutes))) then
      raise exception 'V termínu % už máte jinou lekci.', public._fmt_day(t);
    end if;
  end loop;

  delete from public.private_request_times where request_id = r.id and source = 'instructor';
  insert into public.private_request_times (request_id, source, starts_at)
    select distinct r.id, 'instructor', x from unnest(p_times) x;
  update public.private_requests set status = 'offered', instructor_id = v_uid, offer_note = nullif(trim(p_note), ''),
    offered_at = now(), client_emailed_at = null, updated_at = now() where id = r.id;

  select trim(first_name || ' ' || last_name) into v_name from public.profiles where id = v_uid;
  perform public.notify_staff('private_offered', 'Individuální lekce: ' || v_name || ' nabízí termín',
    r.client_name || ' · čeká se na potvrzení klientem'
      || case when r.client_email is null then '. Klient nemá e-mail, pošlete mu odkaz.' else '' end, '/individualni');
end $$;

-- Vrácení poptávky mezi volné (instruktor svou nabídku, správce cokoli)
create or replace function public.release_private_request(p_request uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.require_active();
  v_staff boolean := public.is_staff();
  r public.private_requests;
  v_occ public.lesson_occurrences;
begin
  select * into r from public.private_requests where id = p_request for update;
  if not found then raise exception 'Poptávka neexistuje.'; end if;
  if not v_staff and (r.status <> 'offered' or r.instructor_id is distinct from v_uid) then
    raise exception 'K této akci nemáte oprávnění.' using errcode = '42501';
  end if;
  if r.status not in ('offered', 'confirmed') then raise exception 'Poptávka už je volná nebo zrušená.'; end if;

  if r.status = 'confirmed' then
    select * into v_occ from public.lesson_occurrences where id = r.occurrence_id for update;
    if v_occ.status = 'completed' or (v_occ.status = 'scheduled' and v_occ.starts_at <= now()) then
      raise exception 'Lekce už proběhla.';
    end if;
    if v_occ.status = 'scheduled' then
      perform public.cancel_occurrence(v_occ.id, 'Hledá se nový trenér');
    end if;
  elsif v_uid is distinct from r.instructor_id then
    perform public.notify(r.instructor_id, 'private_released', 'Individuální lekce byla uvolněna',
      'Správce vrátil poptávku mezi volné. S termínem už nepočítej.', '/individualni');
  else
    perform public.notify_staff('private_released', 'Individuální lekce je zase volná',
      r.client_name || ' · instruktor vzal svou nabídku zpět', '/individualni');
  end if;

  delete from public.private_request_times where request_id = r.id and source = 'instructor';
  update public.private_requests set status = 'new', instructor_id = null, offer_note = null, offered_at = null,
    client_emailed_at = null, confirmed_at = null, occurrence_id = null, updated_at = now() where id = r.id;
end $$;

create or replace function public.cancel_private_request(p_request uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.require_staff();
  r public.private_requests;
  v_occ public.lesson_occurrences;
begin
  select * into r from public.private_requests where id = p_request for update;
  if not found then raise exception 'Poptávka neexistuje.'; end if;
  if r.status = 'cancelled' then return; end if;
  if r.status = 'confirmed' then
    select * into v_occ from public.lesson_occurrences where id = r.occurrence_id for update;
    if v_occ.status = 'completed' or (v_occ.status = 'scheduled' and v_occ.starts_at <= now()) then
      raise exception 'Lekce už proběhla.';
    end if;
    if v_occ.status = 'scheduled' then perform public.cancel_occurrence(v_occ.id, 'Klient lekci zrušil'); end if;
  elsif r.status = 'offered' and r.instructor_id is distinct from v_uid then
    perform public.notify(r.instructor_id, 'private_released', 'Individuální lekce zrušena',
      'Klient už lekci nechce. S termínem nepočítej.', '/individualni');
  end if;
  update public.private_requests set status = 'cancelled', updated_at = now() where id = r.id;
end $$;

-- Kontakt na klienta v detailu lekce: správce a přiřazený instruktor
create or replace function public.lesson_client(p_occurrence uuid)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.require_active();
begin
  return (select jsonb_build_object('name', r.client_name, 'phone', r.client_phone, 'email', r.client_email,
      'persons', r.persons, 'price', r.price, 'note', r.note)
    from public.private_requests r
    where r.occurrence_id = p_occurrence and r.status = 'confirmed'
      and (public.is_staff() or exists (select 1 from public.instructor_assignments a
        where a.occurrence_id = p_occurrence and a.user_id = v_uid and a.status = 'active')));
end $$;

-- ---------------------------------------------------------------------
-- 4) Stránka pro klienta (volá jen server aplikace, klíčem je token v odkazu)
-- ---------------------------------------------------------------------
create or replace function public.client_request_view(p_token uuid)
returns jsonb language sql stable security definer set search_path = public, pg_temp as $$
  select jsonb_build_object(
    'status', case when r.status = 'confirmed' and (o.id is null or o.status = 'cancelled') then 'cancelled' else r.status end,
    'client_name', r.client_name, 'persons', r.persons, 'price', r.price, 'duration_minutes', r.duration_minutes,
    'location', l.name, 'address', l.address, 'offer_note', r.offer_note,
    'starts_at', o.starts_at, 'ends_at', o.ends_at,
    'trainer', case when r.status in ('offered', 'confirmed') then (
      select jsonb_build_object('name', trim(p.first_name || ' ' || p.last_name), 'avatar_url', p.avatar_url, 'bio', p.bio, 'title', p.title)
      from public.profiles p where p.id = case when r.status = 'offered' then r.instructor_id else
        (select a.user_id from public.instructor_assignments a where a.occurrence_id = r.occurrence_id and a.status = 'active' limit 1) end) end,
    'times', case when r.status = 'offered' then coalesce((
      select jsonb_agg(jsonb_build_object('id', t.id, 'starts_at', t.starts_at,
        'available', t.starts_at > now() and not exists (select 1 from public.instructor_assignments a
          where a.user_id = r.instructor_id and a.status = 'active'
            and a.during && tstzrange(t.starts_at, t.starts_at + make_interval(mins => r.duration_minutes)))) order by t.starts_at)
      from public.private_request_times t where t.request_id = r.id and t.source = 'instructor'), '[]') else '[]' end)
  from public.private_requests r
  join public.locations l on l.id = r.location_id
  left join public.lesson_occurrences o on o.id = r.occurrence_id
  where r.token = p_token;
$$;

create or replace function public.client_confirm_time(p_token uuid, p_time uuid)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.private_requests;
  t public.private_request_times;
  v_type public.lesson_types;
  v_lesson uuid;
  v_occ public.lesson_occurrences;
  v_app uuid;
  v_end timestamptz;
  v_desc text;
begin
  select * into r from public.private_requests where token = p_token for update;
  if not found then raise exception 'Odkaz není platný.'; end if;
  if r.status = 'confirmed' then return r.occurrence_id; end if;   -- opakované kliknutí
  if r.status <> 'offered' then raise exception 'Tato nabídka už neplatí.'; end if;
  select * into t from public.private_request_times where id = p_time and request_id = r.id and source = 'instructor';
  if not found then raise exception 'Vybraný termín už není v nabídce.'; end if;
  if t.starts_at <= now() then raise exception 'Vybraný termín už proběhl.'; end if;
  if not exists (select 1 from public.profiles where id = r.instructor_id and is_active) then
    raise exception 'Tato nabídka už neplatí.';
  end if;
  v_end := t.starts_at + make_interval(mins => r.duration_minutes);
  if (t.starts_at at time zone 'Europe/Prague')::date <> (v_end at time zone 'Europe/Prague')::date then
    raise exception 'Vybraný termín není platný.';
  end if;
  if exists (select 1 from public.instructor_assignments a where a.user_id = r.instructor_id and a.status = 'active'
      and a.during && tstzrange(t.starts_at, v_end)) then
    raise exception 'Trenér už má tento čas obsazený. Vyberte prosím jiný.';
  end if;

  select * into v_type from public.lesson_types where code = 'individual';
  v_desc := concat_ws(E'\n', 'Počet osob: ' || r.persons, r.note);
  insert into public.lessons (title, lesson_type_id, location_id, description, required_instructors, credit_multiplier,
    start_time, end_time, recurrence, registration_deadline_hours, created_by)
  values (v_type.name, v_type.id, r.location_id, v_desc, 1, v_type.credit_multiplier,
    (t.starts_at at time zone 'Europe/Prague')::time, (v_end at time zone 'Europe/Prague')::time, 'none', 0, r.created_by)
  returning id into v_lesson;
  insert into public.lesson_occurrences (lesson_id, title, lesson_type_id, location_id, starts_at, ends_at,
    required_instructors, credit_multiplier, description, registration_status)
  values (v_lesson, v_type.name, v_type.id, r.location_id, t.starts_at, v_end, 1, v_type.credit_multiplier, v_desc, 'closed')
  returning * into v_occ;
  insert into public.lesson_applications (occurrence_id, user_id, status, decided_at, decision_note)
  values (v_occ.id, r.instructor_id, 'approved', now(), 'Potvrzeno klientem') returning id into v_app;
  perform public.insert_assignment(v_occ, r.instructor_id, v_app);

  update public.private_requests set status = 'confirmed', occurrence_id = v_occ.id, confirmed_at = now(),
    client_message = null, updated_at = now() where id = r.id;
  perform public.notify(r.instructor_id, 'private_confirmed', 'Klient potvrdil: ' || public._fmt_day(v_occ.starts_at),
    r.client_name || coalesce(' · tel. ' || r.client_phone, '') || ' · cena ' || round(r.price) || ' Kč', '/lekce/' || v_occ.id);
  perform public.notify_staff('private_confirmed', 'Individuální lekce potvrzena: ' || public._fmt_day(v_occ.starts_at),
    r.client_name, '/lekce/' || v_occ.id);
  return v_occ.id;
end $$;

create or replace function public.client_decline_times(p_token uuid, p_message text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  r public.private_requests;
  v_msg text := left(nullif(trim(p_message), ''), 1000);
begin
  select * into r from public.private_requests where token = p_token for update;
  if not found then raise exception 'Odkaz není platný.'; end if;
  if r.status <> 'offered' then raise exception 'Tato nabídka už neplatí.'; end if;
  if v_msg is null then raise exception 'Napište prosím, kdy se vám to hodí.'; end if;
  delete from public.private_request_times where request_id = r.id;
  update public.private_requests set status = 'new', instructor_id = null, offer_note = null, offered_at = null,
    client_emailed_at = null, client_message = v_msg, updated_at = now() where id = r.id;
  perform public.notify(r.instructor_id, 'private_declined', 'Klientovi se termín nehodí',
    'Napsal: ' || v_msg || ' Můžeš mu nabídnout jiný.', '/individualni');
  perform public.notify_staff('private_declined', 'Klientovi se termín nehodí: ' || r.client_name, v_msg, '/individualni');
end $$;

-- ---------------------------------------------------------------------
-- 5) Platby a hotovost
-- ---------------------------------------------------------------------
create or replace function public.record_lesson_payment(p_occurrence uuid, p_method text, p_amount numeric, p_user uuid default null)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_uid uuid := public.require_active();
  v_user uuid := coalesce(p_user, v_uid);
  v_admin boolean := public.is_admin();
  v_occ public.lesson_occurrences;
  v_a uuid;
begin
  if v_user <> v_uid and not v_admin then raise exception 'K této akci nemáte oprávnění.' using errcode = '42501'; end if;
  select * into v_occ from public.lesson_occurrences where id = p_occurrence for update;
  if not found or v_occ.status = 'cancelled' then raise exception 'Lekce neexistuje nebo je zrušená.'; end if;
  if v_occ.starts_at > now() then raise exception 'Platbu lze zadat až po začátku lekce.'; end if;
  if not exists (select 1 from public.lesson_types where id = v_occ.lesson_type_id and code in ('individual', 'individual_own')) then
    raise exception 'Platba se zadává jen u individuálních lekcí.';
  end if;
  select id into v_a from public.instructor_assignments where occurrence_id = p_occurrence and user_id = v_user and status = 'active';
  if not found then raise exception 'Instruktor na této lekci není přiřazen.'; end if;
  if not v_admin and exists (select 1 from public.attendance_records where assignment_id = v_a) then
    raise exception 'Lekce už je schválená. Opravu platby domluvte se správcem.';
  end if;
  if p_method is null or p_method not in ('cash', 'transfer', 'unpaid') then raise exception 'Vyberte způsob platby.'; end if;
  if p_method <> 'unpaid' and (p_amount is null or p_amount <= 0 or p_amount > 100000) then raise exception 'Zadejte částku v Kč.'; end if;
  perform public.ensure_period_open(public.period_of(v_occ.starts_at));

  insert into public.cash_entries (user_id, period, kind, method, amount, occurrence_id, entry_date, created_by)
  values (v_user, public.period_of(v_occ.starts_at), 'payment', p_method,
    case when p_method = 'unpaid' then 0 else round(p_amount, 2) end, p_occurrence,
    (v_occ.starts_at at time zone 'Europe/Prague')::date, v_uid)
  on conflict (occurrence_id, user_id) do update set method = excluded.method, amount = excluded.amount,
    period = excluded.period, entry_date = excluded.entry_date, updated_at = now();
end $$;

create or replace function public.add_cash_handover(p_user uuid, p_amount numeric, p_date date, p_period date, p_note text default null)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare v_uid uuid := public.require_admin(); v_id uuid;
begin
  if p_amount is null or p_amount <= 0 or p_amount > 1000000 then raise exception 'Zadejte částku v Kč.'; end if;
  if p_date is null or p_period is null then raise exception 'Zadejte datum a měsíc výkazu.'; end if;
  if not exists (select 1 from public.profiles where id = p_user) then raise exception 'Instruktor neexistuje.'; end if;
  -- předání se vztahuje k měsíci, za který byla hotovost vybrána (peníze mohou přijít až v dalším)
  perform public.ensure_period_open(date_trunc('month', p_period)::date);
  insert into public.cash_entries (user_id, period, kind, amount, entry_date, note, created_by)
  values (p_user, date_trunc('month', p_period)::date, 'handover', round(p_amount, 2), p_date, nullif(trim(p_note), ''), v_uid)
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.remove_cash_handover(p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_period date;
begin
  perform public.require_admin();
  select period into v_period from public.cash_entries where id = p_id and kind = 'handover' for update;
  if not found then raise exception 'Záznam neexistuje.'; end if;
  perform public.ensure_period_open(v_period);
  delete from public.cash_entries where id = p_id;
end $$;

-- Výkaz: k dosavadnímu výpočtu odměny se připojí hotovost a částka k výplatě.
-- (uzávěrka měsíce ukládá výsledek této funkce, takže se zafixuje i hotovost)
alter function public._compute_statement(uuid, date) rename to _compute_reward;

create function public._compute_statement(p_user uuid, p_period date)
returns jsonb language plpgsql stable security definer set search_path = public, pg_temp as $$
declare
  v_period date := date_trunc('month', p_period)::date;
  v_base jsonb := public._compute_reward(p_user, p_period);
  v_cash numeric; v_handed numeric; v_entries jsonb;
begin
  select coalesce(sum(amount) filter (where kind = 'payment' and method = 'cash'), 0),
         coalesce(sum(amount) filter (where kind = 'handover'), 0)
    into v_cash, v_handed
    from public.cash_entries where user_id = p_user and period = v_period;
  select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'method', c.method, 'amount', c.amount,
      'entry_date', c.entry_date, 'occurrence_id', c.occurrence_id, 'title', o.title, 'note', c.note) order by c.entry_date, c.created_at), '[]')
    into v_entries
    from public.cash_entries c left join public.lesson_occurrences o on o.id = c.occurrence_id
    where c.user_id = p_user and c.period = v_period;
  return v_base || jsonb_build_object('cash_collected', v_cash, 'cash_handed', v_handed,
    'payout_amount', (v_base ->> 'total_amount')::numeric - v_cash + v_handed, 'cash_entries', v_entries);
end $$;

-- ---------------------------------------------------------------------
-- 6) Oprávnění
-- ---------------------------------------------------------------------
revoke execute on function public._compute_statement(uuid, date), public._compute_reward(uuid, date),
  public._fmt_day(timestamptz), public._notify_instructors(text, text, text, text),
  public.client_request_view(uuid), public.client_confirm_time(uuid, uuid), public.client_decline_times(uuid, text)
  from public, anon, authenticated;
grant execute on function public.client_request_view(uuid), public.client_confirm_time(uuid, uuid),
  public.client_decline_times(uuid, text) to service_role;

revoke execute on function public.create_private_request(jsonb), public.private_requests_overview(),
  public.offer_private_times(uuid, timestamptz[], text), public.release_private_request(uuid),
  public.cancel_private_request(uuid), public.lesson_client(uuid),
  public.record_lesson_payment(uuid, text, numeric, uuid), public.add_cash_handover(uuid, numeric, date, date, text),
  public.remove_cash_handover(uuid) from public, anon;
grant execute on function public.create_private_request(jsonb), public.private_requests_overview(),
  public.offer_private_times(uuid, timestamptz[], text), public.release_private_request(uuid),
  public.cancel_private_request(uuid), public.lesson_client(uuid),
  public.record_lesson_payment(uuid, text, numeric, uuid), public.add_cash_handover(uuid, numeric, date, date, text),
  public.remove_cash_handover(uuid) to authenticated, service_role;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.private_requests, public.cash_entries;
  end if;
end $$;
