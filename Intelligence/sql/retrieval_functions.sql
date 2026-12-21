-- Retrieval functions as applied to Supabase on 2026-11-15
-- (migrations `match_chunks_by_type` and `match_chunks_exact_search`).
--
-- Why exact search: the HNSW index returns only ~ef_search (40) nearest rows across ALL labs
-- before the lab/type filter runs, so filtered searches silently came back short (18 of 47
-- Lab 5 chunks, or 2 of 11 graded ones). Ordering by the similarity expression instead of
-- `embedding <=> q` makes Postgres scan exactly: correct with any filter, and fast at a few
-- thousand chunks. Revisit (pgvector iterative scans, or a partial index per lab) past ~50k chunks.

-- Whole-lab search (same signature and output as before; only the ordering changed).
create or replace function public.match_chunks_v2(query_embedding vector, match_count integer default 5,
  match_lab_id text default null, min_similarity double precision default 0.0)
returns table(id bigint, document_id bigint, content text, section text, page_start integer,
              page_end integer, metadata jsonb, type text, similarity double precision)
language sql stable
as $$
  select * from (
    select c.id, c.document_id, c.content, c.section, c.page_start, c.page_end,
           c.metadata, c.type,
           1 - (c.embedding <=> query_embedding) as similarity
    from chunks c
    where (match_lab_id is null or c.lab_id = match_lab_id)
      and c.type is distinct from 'exclude'
  ) m
  where m.similarity >= min_similarity
  order by m.similarity desc
  limit match_count;
$$;

-- One chunk type only. Used for the separate graded-question lookup (match_type =
-- 'assessed_question') so graded chunks are never crowded out of the top 5 by concept chunks.
create or replace function public.match_chunks_by_type(query_embedding vector, match_type text,
  match_count integer default 3, match_lab_id text default null, min_similarity double precision default 0.0)
returns table(id bigint, document_id bigint, content text, section text, page_start integer,
              page_end integer, metadata jsonb, type text, similarity double precision)
language sql stable
as $$
  select * from (
    select c.id, c.document_id, c.content, c.section, c.page_start, c.page_end,
           c.metadata, c.type,
           1 - (c.embedding <=> query_embedding) as similarity
    from chunks c
    where (match_lab_id is null or c.lab_id = match_lab_id)
      and c.type = match_type
  ) m
  where m.similarity >= min_similarity
  order by m.similarity desc
  limit match_count;
$$;
