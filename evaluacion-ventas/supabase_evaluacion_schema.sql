-- =====================================================================
-- SCRIPT DE BASE DE DATOS: EVALUACIÓN DE TALENTO COMERCIAL (SNACKEANDO)
-- =====================================================================
-- Ejecuta este script una sola vez en el SQL Editor de tu panel de Supabase
-- (Proyecto: tjoawvfzipnfmgqokdrk) para habilitar el portal de evaluaciones,
-- control de vigencia de candidatos, auditoría forense y expedientes con CV.

-- 1. Tabla de Candidatos y Accesos Temporales
create table if not exists public.snackeando_eval_candidates (
    id uuid default gen_random_uuid() primary key,
    created_at timestamp with time zone default timezone('utc'::text, now()) not null,
    username text unique not null,
    password text not null,
    full_name text not null,
    email text,
    phone text,
    role_applied text default 'Ejecutivo Comercial B2B' not null,
    expires_at timestamp with time zone not null,
    duration_minutes integer default 20 not null,
    status text default 'Pendiente' not null, -- 'Pendiente', 'En Progreso', 'Completado'
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    cv_filename text,
    cv_text text
);

alter table public.snackeando_eval_candidates disable row level security;

drop policy if exists "Permitir select publica eval_candidates" on public.snackeando_eval_candidates;
create policy "Permitir select publica eval_candidates" on public.snackeando_eval_candidates for select using (true);

drop policy if exists "Permitir insert publica eval_candidates" on public.snackeando_eval_candidates;
create policy "Permitir insert publica eval_candidates" on public.snackeando_eval_candidates for insert with check (true);

drop policy if exists "Permitir update publica eval_candidates" on public.snackeando_eval_candidates;
create policy "Permitir update publica eval_candidates" on public.snackeando_eval_candidates for update using (true) with check (true);

drop policy if exists "Permitir delete publica eval_candidates" on public.snackeando_eval_candidates;
create policy "Permitir delete publica eval_candidates" on public.snackeando_eval_candidates for delete using (true);

-- 2. Tabla de Respuestas, Auditoría de Tiempos y Análisis Clínico
create table if not exists public.snackeando_eval_submissions (
    id uuid default gen_random_uuid() primary key,
    created_at timestamp with time zone default timezone('utc'::text, now()) not null,
    candidate_id uuid references public.snackeando_eval_candidates(id) on delete cascade,
    candidate_username text not null,
    answers jsonb not null default '{}'::jsonb,
    telemetry jsonb not null default '{}'::jsonb,
    audit_diagnosis jsonb not null default '{}'::jsonb,
    scores jsonb not null default '{}'::jsonb,
    clinical_analysis jsonb default '{}'::jsonb,
    interview_rubric jsonb default '{}'::jsonb,
    admin_notes text default ''
);

alter table public.snackeando_eval_submissions disable row level security;

drop policy if exists "Permitir select publica eval_submissions" on public.snackeando_eval_submissions;
create policy "Permitir select publica eval_submissions" on public.snackeando_eval_submissions for select using (true);

drop policy if exists "Permitir insert publica eval_submissions" on public.snackeando_eval_submissions;
create policy "Permitir insert publica eval_submissions" on public.snackeando_eval_submissions for insert with check (true);

drop policy if exists "Permitir update publica eval_submissions" on public.snackeando_eval_submissions;
create policy "Permitir update publica eval_submissions" on public.snackeando_eval_submissions for update using (true) with check (true);

drop policy if exists "Permitir delete publica eval_submissions" on public.snackeando_eval_submissions;
create policy "Permitir delete publica eval_submissions" on public.snackeando_eval_submissions for delete using (true);

-- 3. Candidato de prueba inicial (vigencia 7 días desde la creación)
insert into public.snackeando_eval_candidates (
    username, password, full_name, email, phone, role_applied, expires_at, duration_minutes, status
) values (
    'demo.candidato',
    'SNK2026',
    'Candidato Demo (Prueba Interna)',
    'demo@snackeando.mx',
    '5500000000',
    'Ejecutivo Comercial B2B',
    timezone('utc'::text, now()) + interval '7 days',
    20,
    'Pendiente'
)
on conflict (username) do nothing;


-- 4. Tabla de Clientes B2B, Leads y Cuestionario Maestro de Levantamiento
create table if not exists public.snackeando_b2b_clients (
    id uuid default gen_random_uuid() primary key,
    created_at timestamp with time zone default timezone('utc'::text, now()) not null,
    updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
    company_name text not null,
    legal_name text default '',
    rfc text default '',
    classification text default 'Lead por Contratar' not null, -- 'Lead por Contratar' | 'Cliente Contratado'
    stage text default 'Prospección' not null,
    sales_rep text default 'Jacobo Masri' not null,
    contact_name text default '',
    contact_role text default '',
    contact_phone text default '',
    contact_email text default '',
    municipality text default '',
    address text default '',
    machine_ids text default '',
    headcount integer default 0,
    completion_pct integer default 0,
    questionnaire jsonb not null default '{}'::jsonb
);

alter table public.snackeando_b2b_clients disable row level security;

drop policy if exists "Permitir select publica b2b_clients" on public.snackeando_b2b_clients;
create policy "Permitir select publica b2b_clients" on public.snackeando_b2b_clients for select using (true);

drop policy if exists "Permitir insert publica b2b_clients" on public.snackeando_b2b_clients;
create policy "Permitir insert publica b2b_clients" on public.snackeando_b2b_clients for insert with check (true);

drop policy if exists "Permitir update publica b2b_clients" on public.snackeando_b2b_clients;
create policy "Permitir update publica b2b_clients" on public.snackeando_b2b_clients for update using (true) with check (true);

drop policy if exists "Permitir delete publica b2b_clients" on public.snackeando_b2b_clients;
create policy "Permitir delete publica b2b_clients" on public.snackeando_b2b_clients for delete using (true);

-- 5. Migrar registros temporales de clientes (ej. Funsam) a su tabla independiente y limpiar eval_submissions
insert into public.snackeando_b2b_clients (
    id, created_at, updated_at, company_name, legal_name, rfc,
    classification, stage, sales_rep, contact_name, contact_role,
    contact_phone, contact_email, municipality, address, machine_ids,
    headcount, completion_pct, questionnaire
)
select
    coalesce(nullif(s.answers->>'id', '')::uuid, gen_random_uuid()),
    coalesce(nullif(s.answers->>'created_at', '')::timestamptz, s.created_at, now()),
    coalesce(nullif(s.answers->>'updated_at', '')::timestamptz, s.created_at, now()),
    coalesce(nullif(s.answers->>'company_name', ''), coalesce(s.admin_notes, 'Sin nombre')),
    coalesce(s.answers->>'legal_name', ''),
    coalesce(s.answers->>'rfc', ''),
    coalesce(nullif(s.answers->>'classification', ''), 'Cliente Contratado'),
    coalesce(nullif(s.answers->>'stage', ''), 'Máquina Colocada · Onboarding'),
    coalesce(nullif(s.answers->>'sales_rep', ''), 'Equipo Comercial'),
    coalesce(s.answers->>'contact_name', ''),
    coalesce(s.answers->>'contact_role', ''),
    coalesce(s.answers->>'contact_phone', ''),
    coalesce(s.answers->>'contact_email', ''),
    coalesce(s.answers->>'municipality', ''),
    coalesce(s.answers->>'address', ''),
    coalesce(s.answers->>'machine_ids', ''),
    coalesce(nullif(s.answers->>'headcount', '')::integer, 0),
    coalesce(nullif(s.answers->>'completion_pct', '')::integer, 0),
    s.answers
from public.snackeando_eval_submissions s
where s.candidate_username like '__b2b_client__:%'
on conflict (id) do update set
    updated_at = excluded.updated_at,
    company_name = excluded.company_name,
    legal_name = excluded.legal_name,
    rfc = excluded.rfc,
    classification = excluded.classification,
    stage = excluded.stage,
    sales_rep = excluded.sales_rep,
    contact_name = excluded.contact_name,
    contact_role = excluded.contact_role,
    contact_phone = excluded.contact_phone,
    contact_email = excluded.contact_email,
    municipality = excluded.municipality,
    address = excluded.address,
    machine_ids = excluded.machine_ids,
    headcount = excluded.headcount,
    completion_pct = excluded.completion_pct,
    questionnaire = excluded.questionnaire;

delete from public.snackeando_eval_submissions
where candidate_username like '__b2b_client__:%';
