-- Register Aspire's public X profile sources and enable its social-intelligence pillar.
-- All inserts are idempotent and restricted to the Aspire organisation.

insert into public.competitor_pillars (
  organization_id, competitor_id, pillar_id, enabled, monitoring_configuration
)
select
  c.organization_id, c.id,
  '0c62ff01-e7ae-4518-beb5-f47fc179f304'::uuid,
  true,
  jsonb_build_object(
    'x_scrap_domain', 'aspire_lifestyle',
    'platforms', jsonb_build_array('x'),
    'collection_enabled', true,
    'monitoring_scope', 'public_visible_posts_and_replies'
  )
from public.competitors c
where c.organization_id = 'a16128cf-ec00-41b6-a3cb-d6c1600ea356'::uuid
  and c.is_tracked = true
  and c.is_primary = false
on conflict (organization_id, competitor_id, pillar_id)
do update set
  enabled = true,
  monitoring_configuration =
    coalesce(public.competitor_pillars.monitoring_configuration, '{}'::jsonb)
    || excluded.monitoring_configuration,
  updated_at = now();

with seed(handle, competitor_slug, profile_url, verification_status, is_enabled, notes, verification_source_url) as (
  values
    ('tenlifestyle', 'ten-technologies-group', 'https://x.com/tenlifestyle', 'profile_exists', true,
     'Existing X profile already tracked by X_scrap. Re-check the account display name against Ten Technologies Group during collection.',
     'https://x.com/tenlifestyle'),
    ('AmericanExpress', 'american-express', 'https://x.com/AmericanExpress', 'official_link_verified', true,
     'American Express investor-relations material lists x.com/americanexpress as a company social channel.',
     'https://s26.q4cdn.com/747928648/files/doc_financials/2023/Q4-2023-Earnings-Press-Release.pdf'),
    ('Mastercard', 'mastercard', 'https://x.com/Mastercard', 'official_link_verified', true,
     'X Marketing case study links directly to the @Mastercard global account.',
     'https://marketing.x.com/en_apac/success-stories/mastercard-creates-rugby-world-cup-live-trophies-by-tapping-into-fans-conversations'),
    ('Visa', 'visa', 'https://x.com/Visa', 'official_link_verified', true,
     'Visa corporate social-media page links to the company X profile.',
     'https://corporate.visa.com/en/supporting-info/connect-with-us-on-social-media.html')
)
insert into public.social_profiles (
  organization_id, competitor_id, platform, handle, profile_url,
  account_scope, verification_status, is_enabled, metadata, updated_at
)
select
  'a16128cf-ec00-41b6-a3cb-d6c1600ea356'::uuid,
  c.id, 'x', seed.handle, seed.profile_url, 'global',
  seed.verification_status, seed.is_enabled,
  jsonb_build_object(
    'source_system', 'X_scrap',
    'domain_id', 'aspire_lifestyle',
    'competitor_slug', seed.competitor_slug,
    'verification_notes', seed.notes,
    'verification_source_url', seed.verification_source_url
  ),
  now()
from seed
join public.competitors c
  on c.organization_id = 'a16128cf-ec00-41b6-a3cb-d6c1600ea356'::uuid
 and c.slug = seed.competitor_slug
on conflict (organization_id, platform, handle)
do update set
  competitor_id = excluded.competitor_id,
  profile_url = excluded.profile_url,
  account_scope = excluded.account_scope,
  verification_status = excluded.verification_status,
  is_enabled = excluded.is_enabled,
  metadata = coalesce(public.social_profiles.metadata, '{}'::jsonb) || excluded.metadata,
  updated_at = now();

insert into public.intelligence_sources (
  organization_id, pillar_id, competitor_id, source_name, source_url,
  normalized_url, source_type, trust_level, monitoring_enabled,
  refresh_interval_minutes, configuration
)
select
  p.organization_id,
  '0c62ff01-e7ae-4518-beb5-f47fc179f304'::uuid,
  p.competitor_id,
  'X profile: @' || p.handle,
  p.profile_url,
  lower(regexp_replace(p.profile_url, '/+$', '')),
  'social',
  case when p.verification_status = 'official_link_verified' then 'primary' else 'medium' end,
  p.is_enabled,
  1440,
  jsonb_build_object(
    'platform', 'x',
    'handle', p.handle,
    'profile_url', p.profile_url,
    'verification_status', p.verification_status,
    'domainId', 'aspire_lifestyle',
    'sourceSystem', 'X_scrap'
  )
from public.social_profiles p
where p.organization_id = 'a16128cf-ec00-41b6-a3cb-d6c1600ea356'::uuid
  and p.platform = 'x'
on conflict (organization_id, normalized_url) where normalized_url is not null
do update set
  competitor_id = excluded.competitor_id,
  pillar_id = excluded.pillar_id,
  source_name = excluded.source_name,
  source_url = excluded.source_url,
  source_type = excluded.source_type,
  trust_level = excluded.trust_level,
  monitoring_enabled = excluded.monitoring_enabled,
  refresh_interval_minutes = excluded.refresh_interval_minutes,
  configuration = coalesce(public.intelligence_sources.configuration, '{}'::jsonb)
    || excluded.configuration,
  updated_at = now();

-- Additional competitor account candidates. These profiles are deliberately
-- disabled until current first-party identity and activity are confirmed.

with seed(handle, competitor_slug, profile_url, verification_status, notes, verification_source_url) as (
  values
    ('Collinson', 'collinson-group', 'https://x.com/Collinson', 'candidate',
     'Third-party company profile identifies @Collinson for Collinson Loyalty & Benefits Private Limited; global group identity requires first-party confirmation. Disabled pending verification.',
     'https://www.instafinancials.com/company/collinson-loyalty-benefits-private-limited-U74999MH2004PTC150216'),
    ('OneConcierge', 'one-concierge', 'https://x.com/OneConcierge', 'profile_exists',
     'Indexed X profile bio matches One Concierge and oneconcierge.com, but visible historical posts are approximately eight years old. Disabled pending current first-party confirmation.',
     'https://instalker.org/OneConcierge'),
    ('siennacharles', 'sienna-charles', 'https://x.com/siennacharles', 'candidate',
     'Third-party business directory lists twitter.com/siennacharles alongside Sienna Charles; not confirmed from a first-party link.',
     'https://finalscout.com/company/sienna_charles'),
    ('Q_LDN', 'quintessentially-group', 'https://x.com/Q_LDN', 'inactive',
     'Indexed profile identifies Quintessentially and explicitly states the company is no longer active on Twitter; latest visible posts date to 2019.',
     'https://xitter.gq/Q_LDN'),
    ('sincura', 'the-sincura-group', 'https://x.com/sincura', 'candidate',
     'Third-party directory match for @sincura; not confirmed from the current first-party company social links.',
     'https://www.wiza.co/d/the-sincura-group')
)
insert into public.social_profiles (
  organization_id, competitor_id, platform, handle, profile_url,
  account_scope, verification_status, is_enabled, metadata, updated_at
)
select
  'a16128cf-ec00-41b6-a3cb-d6c1600ea356'::uuid,
  c.id,
  'x',
  s.handle,
  s.profile_url,
  'global_candidate',
  s.verification_status,
  false,
  jsonb_build_object(
    'source_system','X_scrap',
    'domain_id','aspire_lifestyle',
    'competitor_slug',s.competitor_slug,
    'verification_notes',s.notes,
    'verification_source_url',s.verification_source_url
  ),
  now()
from seed s
join public.competitors c
  on c.organization_id='a16128cf-ec00-41b6-a3cb-d6c1600ea356'::uuid
 and c.slug=s.competitor_slug
on conflict (organization_id,platform,handle)
do update set
  competitor_id=excluded.competitor_id,
  profile_url=excluded.profile_url,
  account_scope=excluded.account_scope,
  verification_status=excluded.verification_status,
  is_enabled=false,
  metadata=coalesce(public.social_profiles.metadata,'{}'::jsonb)||excluded.metadata,
  updated_at=now();

insert into public.intelligence_sources (
  organization_id,pillar_id,competitor_id,source_name,source_url,
  normalized_url,source_type,trust_level,monitoring_enabled,
  refresh_interval_minutes,configuration
)
select
  p.organization_id,
  '0c62ff01-e7ae-4518-beb5-f47fc179f304'::uuid,
  p.competitor_id,
  'X profile candidate: @'||p.handle,
  p.profile_url,
  lower(regexp_replace(p.profile_url,'/+$','')),
  'social',
  'low',
  false,
  1440,
  jsonb_build_object(
    'platform','x',
    'handle',p.handle,
    'profile_url',p.profile_url,
    'verification_status',p.verification_status,
    'domainId','aspire_lifestyle',
    'sourceSystem','X_scrap',
    'collection_enabled',false
  )
from public.social_profiles p
where p.organization_id='a16128cf-ec00-41b6-a3cb-d6c1600ea356'::uuid
  and p.platform='x'
  and p.is_enabled=false
  and p.handle in ('Collinson','OneConcierge','siennacharles','Q_LDN','sincura')
on conflict (organization_id,normalized_url) where normalized_url is not null
do update set
  competitor_id=excluded.competitor_id,
  pillar_id=excluded.pillar_id,
  source_name=excluded.source_name,
  source_url=excluded.source_url,
  source_type=excluded.source_type,
  trust_level=excluded.trust_level,
  monitoring_enabled=false,
  configuration=coalesce(public.intelligence_sources.configuration,'{}'::jsonb)||excluded.configuration,
  updated_at=now();
