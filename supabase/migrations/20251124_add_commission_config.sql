-- Criar tabela para armazenar configuração de comissões dinâmicas
CREATE TABLE IF NOT EXISTS commission_config (
  id TEXT PRIMARY KEY DEFAULT 'default',
  use_dynamic_tiers BOOLEAN DEFAULT false,
  sales_tiers JSONB DEFAULT '[]'::jsonb,
  updated_at TIMESTAMP DEFAULT NOW(),
  created_at TIMESTAMP DEFAULT NOW()
);

-- Inserir configuração padrão
INSERT INTO commission_config (id, use_dynamic_tiers, sales_tiers)
VALUES (
  'default',
  false,
  '[
    {
      "id": "1",
      "name": "Iniciante",
      "min_monthly_sales": 0,
      "max_monthly_sales": 2000,
      "reseller_percentage": 65,
      "company_percentage": 35
    },
    {
      "id": "2",
      "name": "Bronze",
      "min_monthly_sales": 2000,
      "max_monthly_sales": 4500,
      "reseller_percentage": 70,
      "company_percentage": 30
    },
    {
      "id": "3",
      "name": "Prata",
      "min_monthly_sales": 4500,
      "max_monthly_sales": 10000,
      "reseller_percentage": 75,
      "company_percentage": 25
    },
    {
      "id": "4",
      "name": "Ouro",
      "min_monthly_sales": 10000,
      "reseller_percentage": 80,
      "company_percentage": 20
    }
  ]'::jsonb
)
ON CONFLICT (id) DO NOTHING;

-- Comentário explicativo
COMMENT ON TABLE commission_config IS 'Armazena a configuração de comissões dinâmicas baseadas em volume de vendas';
