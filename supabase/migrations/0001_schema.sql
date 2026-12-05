-- polygon-netwatch schema
create extension if not exists pg_trgm;

create table if not exists sources (
  id text primary key,
  name text not null,
  base_url text not null,
  license text not null,
  license_url text,
  terms_url text,
  update_frequency text not null,
  interval_minutes integer not null default 1440,
  last_fetched timestamptz,
  status text not null default 'pending' check (status in ('ok','delayed','failed','pending','needs_key','blocked')),
  records_ingested integer not null default 0,
  error_log text,
  requires_key boolean not null default false,
  key_env text,
  requires_payment boolean not null default false,
  is_free_verified boolean not null default true,
  estimated_universe text,
  notes text
);

create table if not exists interaction_types (
  id smallint primary key,
  slug text unique not null,
  name text not null,
  color_name text not null,
  hex text not null,
  hue_deg real not null,
  dash_pattern text not null,
  definition_url text not null
);

create table if not exists entities (
  id bigserial primary key,
  ext_key text unique not null,            -- stable dedupe key, e.g. wd:Q95, lei:XXXX, ofac:123
  name text not null,
  name_norm text not null default '',
  aliases text[] not null default '{}',
  legal_form_code text,
  legal_form_label text,
  legal_form_abbrev text,
  legal_form_source_url text,
  structural_family text not null default 'other'
    check (structural_family in ('corporate','government_soe','ngo_charity','fund_trust_pac','other')),
  classification text not null default 'other'
    check (classification in ('financial','tech','un','humanitarian','media','other')),
  tags text[] not null default '{}',
  country text,
  parent_entity_id bigint references entities(id) on delete set null,
  wikidata_qid text,
  lei text,
  registry_id text,
  logo_url text,
  logo_license text,
  logo_page_url text,
  website text,
  status text not null default 'active' check (status in ('active','dissolved')),
  dissolved_on date,
  degree integer not null default 0,
  weighted_degree double precision not null default 0,
  first_seen timestamptz not null default now(),
  last_updated timestamptz not null default now()
);
create index if not exists entities_class_idx on entities (classification, degree desc);
create index if not exists entities_degree_idx on entities (degree desc);
create index if not exists entities_country_idx on entities (country);
create index if not exists entities_tags_idx on entities using gin (tags);
create index if not exists entities_name_trgm on entities using gin (name gin_trgm_ops);
create index if not exists entities_lei_idx on entities (lei);
create index if not exists entities_qid_idx on entities (wikidata_qid);
create index if not exists entities_name_norm_idx on entities (name_norm);

create table if not exists interactions (
  id bigserial primary key,
  ext_key text unique not null,
  source_entity_id bigint not null references entities(id) on delete cascade,
  target_entity_id bigint not null references entities(id) on delete cascade,
  type_id smallint not null references interaction_types(id),
  amount double precision,
  currency text,
  date date,
  description text,
  confidence real not null default 0.8 check (confidence between 0 and 1),
  media_reported boolean not null default false,
  source_id text not null references sources(id),
  created_at timestamptz not null default now(),
  check (source_entity_id <> target_entity_id)
);
create index if not exists interactions_src_idx on interactions (source_entity_id);
create index if not exists interactions_tgt_idx on interactions (target_entity_id);
create index if not exists interactions_type_idx on interactions (type_id);
create index if not exists interactions_date_idx on interactions (date);

create table if not exists provenance (
  id bigserial primary key,
  element_type text not null check (element_type in ('entity','interaction','logo','attribute','type_definition','chart_selection')),
  element_id bigint not null,
  field text not null default '*',
  source_id text not null references sources(id),
  record_url text not null,
  archived_url text,
  retrieved_at timestamptz not null default now(),
  license text,
  link_status text not null default 'unchecked' check (link_status in ('unchecked','ok','archived','dead')),
  last_link_check timestamptz,
  unique (element_type, element_id, field, record_url)
);
create index if not exists provenance_element_idx on provenance (element_type, element_id);
create index if not exists provenance_check_idx on provenance (last_link_check nulls first);

create table if not exists change_events (
  id bigserial primary key,
  created_at timestamptz not null default now(),
  kind text not null check (kind in ('entity','interaction','dissolution','source_status')),
  source_id text references sources(id),
  source_name text,
  element_id bigint,
  classification text[],
  summary text not null,
  record_url text,
  count integer not null default 1
);
create index if not exists change_events_time_idx on change_events (created_at desc);

create table if not exists ingest_runs (
  id bigserial primary key,
  source_id text references sources(id),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text,
  entities_upserted integer default 0,
  interactions_upserted integer default 0,
  message text
);

-- "No source, no draw": only elements with a live (or archived) provenance link are drawable.
create or replace view drawable_entities as
select e.* from entities e
where exists (
  select 1 from provenance p
  where p.element_type = 'entity' and p.element_id = e.id
    and (p.link_status <> 'dead' or p.archived_url is not null)
);

create or replace view drawable_interactions as
select i.* from interactions i
where exists (
  select 1 from provenance p
  where p.element_type = 'interaction' and p.element_id = i.id
    and (p.link_status <> 'dead' or p.archived_url is not null)
)
and exists (select 1 from drawable_entities a where a.id = i.source_entity_id)
and exists (select 1 from drawable_entities b where b.id = i.target_entity_id);

-- Realtime: browsers read change_events and nothing else directly.
alter table change_events enable row level security;
drop policy if exists "public read change events" on change_events;
create policy "public read change events" on change_events for select using (true);
alter table entities enable row level security;
alter table interactions enable row level security;
alter table provenance enable row level security;
alter table sources enable row level security;
alter table interaction_types enable row level security;
alter table ingest_runs enable row level security;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    begin
      alter publication supabase_realtime add table change_events;
    exception when duplicate_object then null;
    end;
  end if;
end $$;
