-- FoodLens AI v2: Multi-angle Visual RAG reference index & opt-in feedback samples
-- Requires pgvector extension (enabled in 001_init_pgvector.sql)

create table if not exists public.dish_reference_images (
  id uuid primary key default gen_random_uuid(),
  dish_slug text not null references public.dishes(slug) on delete cascade,
  angle_tag text not null default 'other',
  license text not null,
  source_url text,
  image_sha256 text unique not null,
  embedding vector(768) not null,
  created_at timestamptz default now()
);

create index if not exists idx_dish_reference_images_embedding_hnsw
  on public.dish_reference_images
  using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

create index if not exists idx_dish_reference_images_slug
  on public.dish_reference_images (dish_slug);

create or replace function public.match_dish_visual_rag(
  query_embedding vector(768),
  match_count int default 5,
  min_similarity float default 0.65
)
returns table (
  dish_slug text,
  angle_tag text,
  license text,
  source_url text,
  similarity float
)
language sql
stable
set search_path = public, extensions
as $$
  select
    r.dish_slug,
    r.angle_tag,
    r.license,
    r.source_url,
    (1 - (r.embedding <=> query_embedding))::float as similarity
  from public.dish_reference_images r
  where (1 - (r.embedding <=> query_embedding)) >= min_similarity
  order by r.embedding <=> query_embedding asc
  limit greatest(match_count, 1);
$$;

create table if not exists public.feedback_samples (
  id uuid primary key default gen_random_uuid(),
  consent_opt_in boolean not null check (consent_opt_in = true),
  predicted_slug text,
  corrected_slug text,
  corrected_name text not null,
  angle_tag text default 'other',
  user_hint text,
  image_sha256 text,
  embedding vector(768),
  reviewed boolean default false,
  created_at timestamptz default now()
);

create index if not exists idx_feedback_samples_embedding_hnsw
  on public.feedback_samples
  using hnsw (embedding vector_cosine_ops)
  with (m = 16, ef_construction = 64);

alter table public.dish_reference_images enable row level security;
alter table public.feedback_samples enable row level security;

drop policy if exists "Public read access on dish_reference_images" on public.dish_reference_images;
create policy "Public read access on dish_reference_images"
  on public.dish_reference_images
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Service role full access on dish_reference_images" on public.dish_reference_images;
create policy "Service role full access on dish_reference_images"
  on public.dish_reference_images
  for all
  to service_role
  using (true)
  with check (true);

drop policy if exists "Service role full access on feedback_samples" on public.feedback_samples;
create policy "Service role full access on feedback_samples"
  on public.feedback_samples
  for all
  to service_role
  using (true)
  with check (true);
