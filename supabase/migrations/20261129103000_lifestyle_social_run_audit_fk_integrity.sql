-- Retain collection-run audit history while keeping the composite tenant key non-null.
-- A delete-set-null on (organization_id, collection_run_id) would also attempt
-- to null organization_id, violating tenant-key integrity.

alter table public.social_posts
  drop constraint if exists social_posts_org_run_fk;
alter table public.social_posts
  add constraint social_posts_org_run_fk
  foreign key (organization_id, collection_run_id)
  references public.social_collection_runs(organization_id, id)
  on delete restrict;

alter table public.social_post_engagement_snapshots
  drop constraint if exists social_post_engagement_snapshots_run_fk;
alter table public.social_post_engagement_snapshots
  add constraint social_post_engagement_snapshots_run_fk
  foreign key (organization_id, collection_run_id)
  references public.social_collection_runs(organization_id, id)
  on delete restrict;
