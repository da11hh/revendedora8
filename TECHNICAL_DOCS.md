# UP VENDAS CLONE - Documentação Técnica

## Visão Geral

Este é um clone completo da plataforma UP Vendas, uma fintech especializada em vendas diretas com gestão automática de pagamentos e split de comissões.

## Arquitetura

### Multi-Tenant com 4 Níveis Hierárquicos

1. **Plataforma (Admin Master)** - Gerencia todas as empresas
2. **Empresa/Marca (Cliente B2B)** - Possui produtos e revendedores
3. **Revendedor/Consultor** - Vende produtos e recebe comissões
4. **Cliente Final** - Compra os produtos

### Stack Tecnológico

- **Frontend**: React + TypeScript + Vite
- **Backend**: Lovable Cloud (Supabase)
- **Database**: PostgreSQL
- **Edge Functions**: Deno
- **Authentication**: Supabase Auth
- **Storage**: Supabase Storage

## Banco de Dados

### Tabelas Principais

#### Companies (Empresas)
Armazena dados das empresas B2B que usam a plataforma.

**Campos principais:**
- `company_name`, `cnpj`, `trading_name`
- `logo_url`, `primary_color`, `secondary_color`
- `subdomain` - URL personalizada (ex: empresa.upvendas.app)
- `plan_type` - basic | pro | enterprise
- `payment_gateway` - Gateway de pagamento configurado
- `commission_settings` - Configuração de comissões (JSON)
- `minimum_withdrawal` - Valor mínimo para saque
- `withdrawal_fee_percentage` - Taxa percentual de saque

#### Resellers (Revendedores)
Cadastro de revendedores vinculados às empresas.

**Campos principais:**
- `full_name`, `email`, `phone`, `cpf_cnpj`
- `store_url`, `store_slug` - URL da loja (ex: ana.empresa.upvendas.app)
- `commission_percentage` - Percentual de comissão
- `level` - Nível na hierarquia (1-10)
- `sponsor_id` - ID do patrocinador (upline)
- `available_balance` - Saldo disponível para saque
- `pending_balance` - Saldo pendente (em período de carência)
- `total_sales` - Total de vendas realizadas

#### Products (Produtos)
Catálogo de produtos das empresas.

**Campos principais:**
- `sku`, `name`, `slug`
- `price`, `cost_price`
- `images` - Array de URLs (JSON)
- `stock_quantity`, `stock_type` (physical | consignment | dropshipping)
- `category_id` - Categoria do produto
- `is_active`, `featured`

#### Orders (Pedidos)
Todos os pedidos realizados na plataforma.

**Campos principais:**
- `order_number` - Número único do pedido
- `status` - pending | paid | processing | shipped | delivered | cancelled
- `payment_status` - pending | paid | failed | refunded
- `payment_method` - Método de pagamento usado
- `subtotal`, `discount`, `shipping_cost`, `total_amount`
- `commission_data` - Detalhamento do split (JSON)
- `shipping_address`, `tracking_code`

#### Commission Splits
Detalhamento das comissões por pedido.

**Campos principais:**
- `order_id`, `reseller_id`
- `level` - Nível na hierarquia (1-10)
- `percentage`, `amount` - Percentual e valor da comissão
- `status` - pending | released | paid
- `released_at`, `paid_at` - Timestamps de liberação e pagamento

#### Transactions
Histórico de todas as transações financeiras.

**Campos principais:**
- `type` - credit | debit | withdrawal | refund | bonus | commission
- `amount`, `fee`, `net_amount`
- `description`
- `payment_gateway_transaction_id`

#### Payment Links (Funcionalidade Core)
Links de pagamento compartilháveis pelos revendedores.

**Campos principais:**
- `link_token` - Token único do link
- `products` - Produtos incluídos (JSON)
- `total_amount`, `discount_percentage`
- `custom_message` - Mensagem personalizada
- `expires_at` - Data de expiração
- `max_uses`, `current_uses` - Limite e contagem de usos
- `status` - active | used | expired

## Edge Functions (Automação)

### 1. calculate-commission
**Rota**: `/functions/v1/calculate-commission`
**Método**: POST
**Autenticação**: Requerida

Calcula e distribui comissões automaticamente após um pedido ser pago.

**Funcionalidades:**
- Percorre a hierarquia de patrocinadores (até 10 níveis)
- Calcula comissões em cascata ou base fixa
- Credita valores em contas virtuais
- Agenda liberação de saldo após período de carência
- Envia notificações para revendedores

**Entrada:**
```json
{
  "order_id": "uuid"
}
```

**Saída:**
```json
{
  "success": true,
  "splits": [
    {
      "reseller_id": "uuid",
      "level": 1,
      "percentage": 30,
      "amount": 300.00
    }
  ],
  "total_distributed": 480.00,
  "company_retention": 520.00
}
```

### 2. release-balance
**Rota**: `/functions/v1/release-balance`
**Método**: POST
**Autenticação**: Service Role (Cron Job)

Libera saldo pendente após período de carência.

**Funcionalidades:**
- Executa diariamente via Cron Job
- Move saldo de `pending_balance` para `available_balance`
- Cria registros de transação
- Envia notificações aos revendedores

### 3. process-withdrawal
**Rota**: `/functions/v1/process-withdrawal`
**Método**: POST
**Autenticação**: Requerida

Processa solicitações de saque dos revendedores.

**Validações:**
- Valor mínimo configurado pela empresa
- Saldo disponível suficiente
- Dados bancários válidos

**Entrada:**
```json
{
  "amount": 500.00,
  "bank_account": {
    "bank_code": "001",
    "bank_name": "Banco do Brasil",
    "account_type": "checking",
    "account_number": "12345-6",
    "account_digit": "7",
    "branch": "1234"
  }
}
```

**Processamento:**
- Calcula taxas (percentual + fixa)
- Debita do saldo disponível
- Cria registro de saque
- Integra com gateway de pagamento para transferência

### 4. create-payment-link
**Rota**: `/functions/v1/create-payment-link`
**Método**: POST
**Autenticação**: Requerida

Cria links de pagamento compartilháveis.

**Entrada:**
```json
{
  "products": [
    {
      "product_id": "uuid",
      "quantity": 2
    }
  ],
  "discount_percentage": 10,
  "custom_message": "Olá! Confira esta oferta especial!",
  "validity_hours": 168,
  "max_uses": 1
}
```

**Saída:**
```json
{
  "success": true,
  "payment_link": {
    "id": "uuid",
    "token": "ABC123XYZ",
    "url": "https://empresa.upvendas.app/pay/ABC123XYZ",
    "total_amount": 900.00,
    "expires_at": "2024-12-01T00:00:00Z"
  }
}
```

### 5. process-payment
**Rota**: `/functions/v1/process-payment`
**Método**: POST
**Autenticação**: Não requerida (público)

Processa pagamentos de clientes finais.

**Entrada:**
```json
{
  "payment_link_token": "ABC123XYZ",
  "customer": {
    "full_name": "João Silva",
    "email": "joao@email.com",
    "phone": "11999999999",
    "cpf": "12345678900"
  },
  "shipping_address": {
    "zip_code": "01310-100",
    "street": "Av Paulista",
    "number": "1000",
    "city": "São Paulo",
    "state": "SP"
  },
  "payment_method": "credit_card",
  "payment_data": {
    "card_number": "4111111111111111",
    "card_holder": "JOAO SILVA",
    "expiry_month": "12",
    "expiry_year": "2025",
    "cvv": "123"
  }
}
```

**Fluxo:**
1. Valida payment link (validade, uso)
2. Cria ou recupera cliente
3. Gera número único de pedido
4. Cria pedido e itens
5. Integra com gateway de pagamento
6. Atualiza status do pedido
7. Dispara cálculo de comissões
8. Envia notificações

## Sistema de Comissões

### Configuração

As comissões são configuradas por empresa no campo `commission_settings`:

```json
{
  "levels": [
    {
      "level": 1,
      "name": "Revendedor Direto",
      "percentage": 30,
      "type": "percentage"
    },
    {
      "level": 2,
      "name": "Supervisor",
      "percentage": 10,
      "type": "percentage"
    },
    {
      "level": 3,
      "name": "Gerente",
      "percentage": 5,
      "type": "percentage"
    }
  ],
  "company_retention": 55,
  "calculation_method": "cascade",
  "holding_period_days": 30
}
```

### Métodos de Cálculo

#### Cascade (Cascata)
Cada nível recebe % do valor restante após o nível anterior.

**Exemplo:**
- Venda: R$ 1.000,00
- Nível 1 (30%): R$ 300,00
- Restante: R$ 700,00
- Nível 2 (10%): R$ 70,00
- Restante: R$ 630,00
- Nível 3 (5%): R$ 31,50
- Empresa: R$ 598,50

#### Fixed Base (Base Fixa)
Todos os níveis recebem % do valor original.

**Exemplo:**
- Venda: R$ 1.000,00
- Nível 1 (30%): R$ 300,00
- Nível 2 (10%): R$ 100,00
- Nível 3 (5%): R$ 50,00
- Empresa: R$ 550,00

### Período de Carência

Comissões ficam em `pending_balance` por X dias configuráveis antes de serem liberadas para `available_balance`.

Isso protege contra:
- Cancelamentos
- Devoluções
- Fraudes
- Chargebacks

## Integrações de Pagamento

### Gateways Suportados

1. **Stripe** (Recomendado)
2. **Mercado Pago**
3. **PagSeguro**
4. **Asaas**

### Configuração

Cada empresa configura suas credenciais em `gateway_credentials`:

```json
{
  "gateway": "stripe",
  "credentials": {
    "public_key": "pk_live_xxxxx",
    "secret_key": "sk_live_xxxxx",
    "webhook_secret": "whsec_xxxxx"
  },
  "settings": {
    "capture_method": "automatic",
    "statement_descriptor": "MINHA EMPRESA"
  }
}
```

## Cron Jobs Necessários

### 1. Release Balance (Diário)
```bash
0 2 * * * curl -X POST https://[PROJECT].supabase.co/functions/v1/release-balance \
  -H "Authorization: Bearer [SERVICE_ROLE_KEY]"
```

### 2. Expire Payment Links (A cada 6 horas)
```sql
UPDATE payment_links 
SET status = 'expired' 
WHERE expires_at < NOW() AND status = 'active';
```

### 3. Update Order Status (A cada hora)
Verificar status de pedidos com gateways de pagamento.

## Segurança

### Row Level Security (RLS)

Todas as tabelas têm RLS habilitado com políticas específicas:

- **Companies**: Usuários veem apenas suas próprias empresas
- **Resellers**: Revendedores veem seus dados; empresas veem todos os revendedores
- **Orders**: Revendedores veem seus pedidos; empresas veem todos
- **Transactions**: Cada revendedor vê apenas suas transações
- **Payment Links**: Criadores gerenciam; público pode visualizar ativos

### Funções com Security Definer

Funções críticas usam `SECURITY DEFINER` e `SET search_path = public` para evitar:
- Privilege escalation
- SQL injection
- Schema confusion

## Próximos Passos

### 1. Implementar Integrações de Pagamento
- [ ] Stripe Connect
- [ ] Mercado Pago Split
- [ ] PagSeguro Transparent

### 2. Sistema de Notificações
- [ ] Push notifications (PWA)
- [ ] E-mail transacional
- [ ] SMS (opcional)
- [ ] WhatsApp Business API

### 3. Relatórios e Analytics
- [ ] Dashboard com métricas
- [ ] Exportação de relatórios (PDF/Excel)
- [ ] Gráficos de performance
- [ ] Análise de vendas por região

### 4. Funcionalidades Avançadas
- [ ] Sistema de cupons de desconto
- [ ] Programa de indicação com bônus
- [ ] Gamificação e rankings
- [ ] Metas e desafios
- [ ] Marketplace de produtos

### 5. Mobile App
- [ ] React Native ou Flutter
- [ ] Biometria para login
- [ ] Notificações push nativas
- [ ] Compartilhamento social
- [ ] QR Code para pagamentos

## Monitoramento

### Logs Importantes

Todos os edge functions têm logs detalhados:

```typescript
console.log('Action:', data);
console.error('Error:', error);
```

Acesse os logs em: **Lovable Cloud → Edge Functions → Logs**

### Métricas a Monitorar

1. **Taxa de conversão** de payment links
2. **Tempo médio** de processamento de pedidos
3. **Taxa de erro** em pagamentos
4. **Valor médio** de pedido
5. **Comissões médias** por nível
6. **Taxa de churn** de revendedores
7. **Performance** de edge functions

## Suporte

Para dúvidas ou problemas, consulte:
- Documentação do Lovable Cloud
- Logs de edge functions
- Tabela de notificações
- Analytics do banco de dados

## Licença

Proprietário - Uso interno apenas