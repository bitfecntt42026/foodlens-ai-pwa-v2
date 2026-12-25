-- FoodLens AI v2: pgvector schema for dish similarity & semantic cache
create extension if not exists vector;

create table if not exists public.dishes (
  slug text primary key,
  name_vi text not null,
  name_en text,
  region text,
  category text,
  noodle_type text,
  broth_type text,
  payload jsonb not null,
  embedding vector(768),
  updated_at timestamptz default now()
);

create index if not exists idx_dishes_embedding_hnsw
  on public.dishes
  using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

create table if not exists public.semantic_cache (
  id uuid primary key default gen_random_uuid(),
  image_sha256 text unique not null,
  model text not null,
  embedding vector(768),
  result jsonb not null,
  created_at timestamptz default now(),
  expires_at timestamptz
);

create index if not exists idx_semantic_cache_embedding_hnsw
  on public.semantic_cache
  using hnsw (embedding vector_cosine_ops);

create or replace function public.match_dishes(
  query_embedding vector(768),
  match_count int default 4,
  exclude_slug text default ''
)
returns table (
  slug text,
  name_vi text,
  name_en text,
  region text,
  category text,
  payload jsonb,
  similarity float
)
language sql
stable
set search_path = public, extensions
as $$
  select
    d.slug,
    d.name_vi,
    d.name_en,
    d.region,
    d.category,
    d.payload,
    (1 - (d.embedding <=> query_embedding))::float as similarity
  from public.dishes d
  where d.embedding is not null
    and (exclude_slug = '' or d.slug <> exclude_slug)
  order by d.embedding <=> query_embedding asc
  limit greatest(match_count, 1);
$$;

create or replace function public.match_semantic_cache(
  query_embedding vector(768),
  similarity_threshold float default 0.96
)
returns table (
  id uuid,
  image_sha256 text,
  model text,
  result jsonb,
  similarity float
)
language sql
stable
set search_path = public, extensions
as $$
  select
    sc.id,
    sc.image_sha256,
    sc.model,
    sc.result,
    (1 - (sc.embedding <=> query_embedding))::float as similarity
  from public.semantic_cache sc
  where sc.embedding is not null
    and (sc.expires_at is null or sc.expires_at > now())
    and (1 - (sc.embedding <=> query_embedding)) >= similarity_threshold
  order by sc.embedding <=> query_embedding asc
  limit 1;
$$;

alter table public.dishes enable row level security;
alter table public.semantic_cache enable row level security;

drop policy if exists "Public read access on dishes" on public.dishes;
create policy "Public read access on dishes"
  on public.dishes
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Service role full access on semantic_cache" on public.semantic_cache;
create policy "Service role full access on semantic_cache"
  on public.semantic_cache
  for all
  to service_role
  using (true)
  with check (true);
