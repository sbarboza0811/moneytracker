create table if not exists public.despesas_lancamentos (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 descricao text not null check (length(trim(descricao)) between 1 and 250),
 tipo text not null check(tipo in ('despesa','receita')),
 valor numeric(14,2) not null check(valor > 0),
 data date not null,
 categoria text not null,
 pessoa text not null default 'Família',
 pagamento text not null default 'Pix',
 conta text not null default '',
 status text not null default 'Pendente' check(status in ('Pago','Pendente')),
 observacao text not null default '',
 grupo uuid,
 parcela integer not null default 1 check(parcela > 0),
 parcelas integer not null default 1 check(parcelas >= parcela),
 criado_em timestamptz not null default now()
);
alter table public.despesas_lancamentos enable row level security;
revoke all on public.despesas_lancamentos from anon;
grant select,insert,update,delete on public.despesas_lancamentos to authenticated;
create policy despesas_proprietario on public.despesas_lancamentos for all to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
create index if not exists despesas_user_data_idx on public.despesas_lancamentos(user_id,data);
create table if not exists public.despesas_metas (
 user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
 mes date not null check(extract(day from mes)=1),
 categoria text not null,
 valor numeric(14,2) not null check(valor>0),
 primary key(user_id,mes,categoria)
);
alter table public.despesas_metas enable row level security;
revoke all on public.despesas_metas from anon;
grant select,insert,update,delete on public.despesas_metas to authenticated;
create policy despesas_metas_proprietario on public.despesas_metas for all to authenticated using ((select auth.uid())=user_id) with check ((select auth.uid())=user_id);
