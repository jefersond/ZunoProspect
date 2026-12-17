-- Perfil do assinante (seller_type): troca o "tipo de serviço" digital por um perfil de negócio.
-- O perfil define o foco do que a Zuno procura e permite atender quem não vende serviço digital.
--
-- Perfis:
--   servicos_digitais  -> tráfego, social media, sites, design, automação, CRM, SEO (público atual)
--   servicos_empresas  -> contabilidade, consultoria, segurança eletrônica, manutenção, TI
--   fornecedor         -> vende produtos para empresas (indústria, atacado, distribuidora)
--   representante      -> representante comercial ou vendedor autônomo
--   outro              -> descreve o que vende
--
-- A categoria de serviço (service_category) continua existindo, mas só é usada no perfil servicos_digitais.
--
-- Impacto em dados existentes: quem já tem categoria preenchida vira servicos_digitais (era o único público
-- da Zuno até aqui). Nenhuma linha é apagada; leads.foco não muda.
--
-- Rollback (Reversibilidade):
--   ALTER TABLE public.seller_profiles DROP CONSTRAINT IF EXISTS seller_profiles_seller_type_check;
--   ALTER TABLE public.seller_profiles DROP COLUMN IF EXISTS seller_type;

set local lock_timeout = '3s';

alter table public.seller_profiles
  add column if not exists seller_type text not null default '';

alter table public.seller_profiles
  drop constraint if exists seller_profiles_seller_type_check;

alter table public.seller_profiles
  add constraint seller_profiles_seller_type_check check (
    seller_type in ('', 'servicos_digitais', 'servicos_empresas', 'fornecedor', 'representante', 'outro')
  );

update public.seller_profiles
   set seller_type = 'servicos_digitais'
 where seller_type = ''
   and service_category <> '';

comment on column public.seller_profiles.seller_type is
  'Perfil do assinante (servicos_digitais, servicos_empresas, fornecedor, representante, outro). Define o foco da busca e da análise. service_category só vale para servicos_digitais.';
