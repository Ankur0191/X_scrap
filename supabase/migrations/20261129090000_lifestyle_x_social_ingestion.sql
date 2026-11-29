-- Aspire Lifestyle X ingestion tables.
-- Tenant scope: organization_id is required on every record; RLS mirrors Rivalmap source permissions.

create table if not exists public.social_profiles (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  competitor_id uuid not null,
  platform text not null default 'x',
  handle text not null,
  profile_url text not null,
  account_scope text not null default 'global',
  verification_status text not null default 'candidate',
  is_enabled boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint social_profiles_org_competitor_fk
    foreign key (organization_id, competitor_id)
    references public.competitors(organization_id, id) on delete cascade,
  constraint social_profiles_org_platform_handle_key
    unique (organization_id, platform, handle),
  constraint social_profiles_org_id_key unique (organization_id, id)
);

create table if not exists public.social_collection_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  platform text not null default 'x',
  mode text not null default 'mixed',
  status text not null default 'queued',
  started_at timestamptz not null default now(),
  completed_at timestamptz,
  requested_limit integer not null default 0,
  posts_fetched integer not null default 0,
  posts_upserted integer not null default 0,
  profiles_checked integer not null default 0,
  estimated_cost_usd numeric(12,4) not null default 0,
  actual_cost_usd numeric(12,4) not null default 0,
  query_text text,
  config jsonb not null default '{}'::jsonb,
  error_message text,
  created_at timestamptz not null default now(),
  constraint social_collection_runs_status_check
    check (status in ('queued','running','succeeded','partial','failed','cancelled')),
  constraint social_collection_runs_mode_check
    check (mode in ('latest','backfill','mixed','manual')),
  constraint social_collection_runs_org_id_key unique (organization_id, id)
);

create table if not exists public.social_posts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  competitor_id uuid not null,
  platform text not null default 'x',
  external_id text not null,
  author_id text,
  author_username text,
  post_url text,
  post_text text not null default '',
  published_at timestamptz not null,
  collected_at timestamptz not null default now(),
  language text,
  public_metrics jsonb not null default '{}'::jsonb,
  source_kind text not null default 'profile_timeline',
  metadata jsonb not null default '{}'::jsonb,
  post_type text not null default 'unknown',
  is_thread_reply boolean not null default false,
  is_thread_ancestor boolean not null default false,
  conversation_root_external_id text,
  conversation_root_external_ids text[] not null default '{}'::text[],
  parent_external_id text,
  tracked_handle text not null,
  source_payload jsonb not null default '{}'::jsonb,
  collection_run_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint social_posts_org_competitor_fk
    foreign key (organization_id, competitor_id)
    references public.competitors(organization_id, id) on delete restrict,
  constraint social_posts_org_run_fk
    foreign key (organization_id, collection_run_id)
    references public.social_collection_runs(organization_id, id) on delete set null,
  constraint social_posts_org_competitor_platform_external_key
    unique (organization_id, competitor_id, platform, external_id)
);

create table if not exists public.social_post_engagement_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  competitor_id uuid not null,
  platform text not null default 'x',
  external_id text not null,
  tracked_handle text not null,
  snapshot_at timestamptz not null,
  metrics jsonb not null default '{}'::jsonb,
  previous_metrics jsonb,
  source_payload jsonb not null default '{}'::jsonb,
  collection_run_id uuid,
  created_at timestamptz not null default now(),
  constraint social_post_engagement_snapshots_org_competitor_fk
    foreign key (organization_id, competitor_id)
    references public.competitors(organization_id, id) on delete cascade,
  constraint social_post_engagement_snapshots_post_fk
    foreign key (organization_id, competitor_id, platform, external_id)
    references public.social_posts(organization_id, competitor_id, platform, external_id)
    on delete cascade,
  constraint social_post_engagement_snapshots_run_fk
    foreign key (organization_id, collection_run_id)
    references public.social_collection_runs(organization_id, id) on delete set null,
  constraint social_post_engagement_snapshots_unique
    unique (organization_id, competitor_id, platform, external_id, snapshot_at)
);

create index if not exists social_profiles_org_enabled_idx
  on public.social_profiles(organization_id, is_enabled, platform);
create index if not exists social_posts_org_competitor_published_idx
  on public.social_posts(organization_id, competitor_id, published_at desc);
create index if not exists social_posts_org_published_idx
  on public.social_posts(organization_id, published_at desc);
create index if not exists social_posts_tracked_handle_idx
  on public.social_posts(organization_id, tracked_handle, published_at desc);
create index if not exists social_engagement_snapshots_org_post_idx
  on public.social_post_engagement_snapshots(organization_id, competitor_id, external_id, snapshot_at desc);
create index if not exists social_collection_runs_org_created_idx
  on public.social_collection_runs(organization_id, created_at desc);

alter table public.social_profiles enable row level security;
alter table public.social_collection_runs enable row level security;
alter table public.social_posts enable row level security;
alter table public.social_post_engagement_snapshots enable row level security;

drop policy if exists social_profiles_org_read on public.social_profiles;
create policy social_profiles_org_read on public.social_profiles
  for select to authenticated using (app_private.is_org_member(organization_id));
drop policy if exists social_profiles_sources_manage on public.social_profiles;
create policy social_profiles_sources_manage on public.social_profiles
  for all to authenticated
  using (app_private.has_permission(organization_id, 'sources.manage'::text))
  with check (app_private.has_permission(organization_id, 'sources.manage'::text));

drop policy if exists social_collection_runs_org_read on public.social_collection_runs;
create policy social_collection_runs_org_read on public.social_collection_runs
  for select to authenticated using (app_private.is_org_member(organization_id));
drop policy if exists social_collection_runs_sources_manage on public.social_collection_runs;
create policy social_collection_runs_sources_manage on public.social_collection_runs
  for all to authenticated
  using (app_private.has_permission(organization_id, 'sources.manage'::text))
  with check (app_private.has_permission(organization_id, 'sources.manage'::text));

drop policy if exists social_posts_org_read on public.social_posts;
create policy social_posts_org_read on public.social_posts
  for select to authenticated using (app_private.is_org_member(organization_id));
drop policy if exists social_posts_sources_manage on public.social_posts;
create policy social_posts_sources_manage on public.social_posts
  for all to authenticated
  using (app_private.has_permission(organization_id, 'sources.manage'::text))
  with check (app_private.has_permission(organization_id, 'sources.manage'::text));

drop policy if exists social_engagement_org_read on public.social_post_engagement_snapshots;
create policy social_engagement_org_read on public.social_post_engagement_snapshots
  for select to authenticated using (app_private.is_org_member(organization_id));
drop policy if exists social_engagement_sources_manage on public.social_post_engagement_snapshots;
create policy social_engagement_sources_manage on public.social_post_engagement_snapshots
  for all to authenticated
  using (app_private.has_permission(organization_id, 'sources.manage'::text))
  with check (app_private.has_permission(organization_id, 'sources.manage'::text));

grant select, insert, update, delete on public.social_profiles to authenticated;
grant select, insert, update, delete on public.social_collection_runs to authenticated;
grant select, insert, update, delete on public.social_posts to authenticated;
grant select, insert, update, delete on public.social_post_engagement_snapshots to authenticated;
grant all on public.social_profiles to service_role;
grant all on public.social_collection_runs to service_role;
grant all on public.social_posts to service_role;
grant all on public.social_post_engagement_snapshots to service_role;
