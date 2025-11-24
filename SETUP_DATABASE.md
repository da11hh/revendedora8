# Configuração do Banco de Dados UP Vendas

## Passo a Passo para Configurar o Banco Supabase

### 1. Acessar o Supabase Dashboard

1. Acesse [Supabase Dashboard](https://app.supabase.com)
2. Abra seu projeto
3. No menu lateral, clique em **SQL Editor**

### 2. Executar a Migration Completa

1. Clique em **New query**
2. Copie TODO o conteúdo do arquivo `supabase/migrations/20251123174554_remix_migration_from_pg_dump.sql`
3. Cole no editor SQL
4. Clique em **Run** para executar

**Importante**: Essa migration cria:
- Todas as tabelas (empresas, revendedores, produtos, pedidos, etc.)
- Políticas RLS (Row Level Security) para proteção de dados
- Funções auxiliares para o sistema
- Triggers automáticos

### 3. Criar Dados de Teste

Após executar a migration, execute este script SQL para criar dados de demonstração:

```sql
-- Nota: Primeiro faça signup no sistema para criar seu usuário

-- 1. Criar empresa de teste (substitua SEU_USER_ID pelo seu UUID)
INSERT INTO public.companies (
  id,
  user_id,
  company_name,
  trading_name,
  primary_color,
  secondary_color,
  plan_type,
  commission_settings,
  is_active
) VALUES (
  gen_random_uuid(),
  'SEU_USER_ID',  -- SUBSTITUIR!
  'Empresa Demo',
  'Demo Store',
  '#7C3AED',
  '#F59E0B',
  'pro',
  '{"levels": [{"level": 1, "percentage": 10}, {"level": 2, "percentage": 5}], "company_retention": 50, "calculation_method": "cascade", "holding_period_days": 30}'::jsonb,
  true
);

-- 2. Criar revendedor (substitua SEU_USER_ID e COMPANY_ID)
INSERT INTO public.resellers (
  id,
  company_id,
  user_id,
  full_name,
  email,
  phone,
  store_slug,
  commission_percentage,
  level,
  available_balance,
  pending_balance,
  is_active
) VALUES (
  gen_random_uuid(),
  (SELECT id FROM companies WHERE user_id = 'SEU_USER_ID' LIMIT 1),
  'SEU_USER_ID',  -- SUBSTITUIR!
  'Revendedor Demo',
  'revendedor@demo.com',
  '(11) 99999-9999',
  'revendedor-demo',
  10.00,
  1,
  1500.00,
  850.00,
  true
);

-- 3. Criar role de revendedor
INSERT INTO public.user_roles (user_id, role)
VALUES ('SEU_USER_ID', 'reseller');  -- SUBSTITUIR!

-- 4. Criar produtos
INSERT INTO public.products (
  company_id,
  sku,
  name,
  slug,
  description,
  price,
  cost_price,
  stock_quantity,
  is_active,
  featured
)
SELECT 
  c.id as company_id,
  'PROD-00' || s.n,
  'Produto ' || s.n,
  'produto-' || s.n,
  'Descrição do produto ' || s.n,
  (100 + s.n * 50.0)::numeric(10,2),
  (50 + s.n * 25.0)::numeric(10,2),
  100,
  true,
  s.n <= 2
FROM companies c
CROSS JOIN generate_series(1, 5) as s(n)
WHERE c.user_id = 'SEU_USER_ID'  -- SUBSTITUIR!
LIMIT 5;
```

### 4. Como Obter seu USER_ID

Execute esta query após fazer login no sistema:

```sql
SELECT id, email FROM auth.users WHERE email = 'SEU_EMAIL@example.com';
```

Copie o `id` retornado e substitua `SEU_USER_ID` nos scripts acima.

### 5. Verificar se Funcionou

Execute para verificar:

```sql
-- Ver empresas
SELECT * FROM companies;

-- Ver revendedores  
SELECT * FROM resellers;

-- Ver produtos
SELECT * FROM products;
```

## Pronto!

Agora você pode fazer login no sistema como revendedor e verá os dados nas páginas.
