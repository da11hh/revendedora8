# 🧪 Instruções de Teste - Sistema de Pagamento com Split

## 📋 Visão Geral

Este documento contém instruções detalhadas para testar manualmente o sistema de pagamento com split automático.

---

## ⚙️ PRÉ-REQUISITOS

### 1. Variáveis de Ambiente

Antes de começar os testes, certifique-se de ter configurado:

```bash
# Frontend (.env ou Replit Secrets)
VITE_SUPABASE_URL=https://seu-projeto.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sua-chave-publica
VITE_STRIPE_PUBLISHABLE_KEY=pk_test_xxxxx

# Backend (Supabase Secrets)
STRIPE_SECRET_KEY=sk_test_xxxxx
STRIPE_WEBHOOK_SECRET=whsec_xxxxx
```

### 2. Banco de Dados

Execute a migração para criar a tabela `sales_with_split`:

```sql
-- Via Supabase Dashboard > SQL Editor
-- Cole o conteúdo de: supabase/migrations/20251124000000_create_sales_with_split.sql
```

### 3. Stripe Test Mode

Configure sua conta Stripe em **Test Mode**:
- Dashboard: https://dashboard.stripe.com/test/
- Use cartões de teste do Stripe
- Configure webhook endpoint

---

## 🧪 TESTES MANUAIS

### Teste 1: Venda com Dinheiro ✅

**Objetivo:** Validar venda instantânea sem gateway

**Passos:**
1. Acesse `/reseller/store` (página Minha Loja)
2. Clique no botão "Vender" (ícone carrinho) em qualquer produto
3. Selecione **"Dinheiro"**
4. Clique em **"Confirmar Venda"**

**Resultado Esperado:**
- ✅ Mensagem de sucesso aparece
- ✅ Estoque do produto diminui em 1 unidade
- ✅ Venda é registrada no banco com status "confirmada"
- ✅ Split 70/30 calculado e salvo

**Validação no Banco:**
```sql
SELECT * FROM sales_with_split 
WHERE payment_method = 'dinheiro' 
ORDER BY created_at DESC 
LIMIT 1;
```

Deve mostrar:
- `paid = true`
- `status = 'confirmada'`
- `reseller_amount` e `company_amount` corretos

---

### Teste 2: Venda com PIX 📱

**Objetivo:** Validar geração de QR Code PIX via Stripe

**Passos:**
1. Acesse `/reseller/store`
2. Clique em "Vender" em um produto
3. Selecione **"PIX"**
4. Clique em **"Confirmar Venda"**
5. Você será redirecionado para `/reseller/payment/pix/:saleId`

**Resultado Esperado:**
- ✅ QR Code PIX é exibido visualmente
- ✅ Código PIX está disponível para copiar
- ✅ Contador mostra tempo restante (1 hora)
- ✅ Página verifica pagamento a cada 5 segundos

**Simulação de Pagamento (Stripe Test Mode):**

1. Acesse o Stripe Dashboard (Test Mode)
2. Vá em "Payments" → encontre o Payment Intent criado
3. Clique no Payment Intent
4. Clique em "..." (três pontos) → "Simulate payment"
5. Selecione "Succeeded"

**Validação Após Pagamento:**
- ✅ Página detecta pagamento automaticamente
- ✅ Mensagem de sucesso é exibida
- ✅ Estoque é baixado
- ✅ Status da venda muda para "confirmada"

**Validação no Banco:**
```sql
SELECT * FROM sales_with_split 
WHERE payment_method = 'pix' 
ORDER BY created_at DESC 
LIMIT 1;
```

Deve mostrar:
- `paid = true`
- `pix_qrcode` preenchido
- `pix_qrcode_text` preenchido
- `pix_expires_at` com data futura
- `gateway_charge_id` com o Payment Intent ID

---

### Teste 3: Venda com Cartão 💳

**Objetivo:** Validar pagamento com cartão via Stripe Elements

**Passos:**
1. Acesse `/reseller/store`
2. Clique em "Vender" em um produto
3. Selecione **"Cartão"**
4. Clique em **"Confirmar Venda"**
5. Você será redirecionado para `/reseller/payment/card/:saleId`
6. Preencha os dados do cartão de teste:
   - **Número:** 4242 4242 4242 4242
   - **Data:** 12/34
   - **CVC:** 123
7. Clique em **"Pagar"**

**Resultado Esperado:**
- ✅ Formulário de cartão seguro (Stripe Elements)
- ✅ Validação em tempo real
- ✅ Processamento do pagamento
- ✅ Mensagem de sucesso
- ✅ Redirecionamento para `/reseller/sales`

**Validação no Banco:**
```sql
SELECT * FROM sales_with_split 
WHERE payment_method = 'cartao' 
ORDER BY created_at DESC 
LIMIT 1;
```

Deve mostrar:
- `paid = true`
- `card_last4 = '4242'`
- `card_brand` preenchido
- `gateway_charge_id` com o Payment Intent ID

---

### Teste 4: Baixa Automática de Estoque 📦

**Objetivo:** Validar que estoque é baixado automaticamente via trigger

**Passos:**
1. Anote o estoque atual de um produto
2. Realize uma venda (qualquer método)
3. Confirme o pagamento
4. Verifique o estoque novamente

**Validação:**
```sql
-- Antes da venda
SELECT id, description, stock_quantity FROM products WHERE id = 'xxx';

-- Depois da venda
SELECT id, description, stock_quantity FROM products WHERE id = 'xxx';
```

**Resultado Esperado:**
- ✅ `stock_quantity` diminui em 1
- ✅ Acontece automaticamente quando `paid = true`

---

### Teste 5: Cálculo de Split 70/30 💰

**Objetivo:** Validar cálculo correto do split

**Passos:**
1. Venda um produto de **R$ 100,00**
2. Verifique os valores no banco

**Validação:**
```sql
SELECT 
  total_amount,
  reseller_amount,
  company_amount,
  commission_percentage
FROM sales_with_split 
WHERE total_amount = 100.00
ORDER BY created_at DESC 
LIMIT 1;
```

**Resultado Esperado:**
- ✅ `total_amount = 100.00`
- ✅ `reseller_amount = 70.00` (70%)
- ✅ `company_amount = 30.00` (30%)
- ✅ `commission_percentage = 70.00`

**Validação da Soma:**
```sql
SELECT 
  total_amount,
  reseller_amount + company_amount AS calculated_total,
  (total_amount = reseller_amount + company_amount) AS is_correct
FROM sales_with_split 
ORDER BY created_at DESC 
LIMIT 5;
```

Todos devem ter `is_correct = true`

---

### Teste 6: Webhook do Stripe 🔗

**Objetivo:** Validar recebimento e processamento de webhooks

**Configuração do Webhook:**
1. Acesse Stripe Dashboard → Developers → Webhooks
2. Adicione endpoint: `https://seu-projeto.supabase.co/functions/v1/stripe-webhook`
3. Selecione eventos:
   - `payment_intent.succeeded`
   - `payment_intent.payment_failed`
   - `payment_intent.canceled`
4. Copie o **Signing Secret** → Configure como `STRIPE_WEBHOOK_SECRET`

**Teste:**
1. Realize uma venda com PIX ou Cartão
2. Pague (ou simule no Stripe Dashboard)
3. Verifique os logs do webhook

**Validação:**
```sql
-- Verificar se a venda foi atualizada
SELECT 
  id, 
  status, 
  paid, 
  paid_at,
  gateway_charge_id
FROM sales_with_split 
WHERE gateway_charge_id = 'pi_xxx'
LIMIT 1;
```

**Resultado Esperado:**
- ✅ `paid = true`
- ✅ `paid_at` preenchido
- ✅ `status = 'confirmada'`

---

### Teste 7: Comissões Multi-Nível 🎯

**Objetivo:** Validar cálculo de comissões multi-nível

**Pré-requisito:**
- Hierarquia de revendedores configurada (nível 1, 2, 3)
- Configuração de comissões na empresa

**Passos:**
1. Criar/usar revendedor de nível 1 com sponsor (nível 2)
2. Realizar venda
3. Verificar comissões calculadas

**Validação:**
```sql
-- Verificar comissões calculadas
SELECT 
  cs.level,
  cs.percentage,
  cs.amount,
  cs.status,
  r.full_name AS reseller_name
FROM commission_splits cs
JOIN resellers r ON r.id = cs.reseller_id
WHERE cs.order_id = 'xxx'
ORDER BY cs.level;
```

**Resultado Esperado:**
- ✅ Comissão de nível 1 (30% do valor)
- ✅ Comissão de nível 2 (10% do restante em cascade)
- ✅ Status inicial = 'pending'
- ✅ Scheduled releases criados

---

### Teste 8: Validação de Estoque Zerado ❌

**Objetivo:** Validar que venda não é permitida sem estoque

**Passos:**
1. Escolha produto com estoque = 0
2. Tente vender

**Resultado Esperado:**
- ✅ Erro: "Produto sem estoque disponível"
- ✅ Venda não é criada

---

### Teste 9: Expiração do PIX ⏰

**Objetivo:** Validar expiração de QR Code PIX

**Passos:**
1. Gere uma venda com PIX
2. NÃO pague
3. Aguarde 1 hora

**Resultado Esperado:**
- ✅ Contador chega a 00:00
- ✅ Mensagem de expiração
- ✅ QR Code não pode mais ser usado

---

### Teste 10: Cartão Recusado ❌

**Objetivo:** Validar tratamento de pagamento recusado

**Passos:**
1. Venda com cartão
2. Use cartão de teste recusado: `4000 0000 0000 0002`
3. Tente pagar

**Resultado Esperado:**
- ✅ Erro é exibido
- ✅ Venda permanece com `paid = false`
- ✅ Estoque NÃO é baixado

---

## 📊 CHECKLIST DE TESTES

Use este checklist para garantir que todos os testes foram executados:

- [ ] Teste 1: Venda com Dinheiro
- [ ] Teste 2: Venda com PIX
- [ ] Teste 3: Venda com Cartão
- [ ] Teste 4: Baixa Automática de Estoque
- [ ] Teste 5: Cálculo de Split 70/30
- [ ] Teste 6: Webhook do Stripe
- [ ] Teste 7: Comissões Multi-Nível
- [ ] Teste 8: Validação de Estoque Zerado
- [ ] Teste 9: Expiração do PIX
- [ ] Teste 10: Cartão Recusado

---

## 🔍 DEBUGGING

### Ver Logs do Edge Function

```bash
# Via Supabase CLI
supabase functions logs stripe-webhook
supabase functions logs stripe-create-payment-intent
supabase functions logs calculate-commission
```

### Verificar Webhooks no Stripe

1. Stripe Dashboard → Developers → Webhooks
2. Clique no endpoint
3. Veja "Recent deliveries"
4. Verifique status code (200 = sucesso)

### Verificar Tabela de Vendas

```sql
-- Últimas 10 vendas
SELECT 
  id,
  payment_method,
  status,
  paid,
  total_amount,
  reseller_amount,
  company_amount,
  created_at
FROM sales_with_split 
ORDER BY created_at DESC 
LIMIT 10;
```

### Verificar Produtos

```sql
-- Produtos com estoque baixo
SELECT 
  id,
  description,
  reference,
  price,
  stock_quantity
FROM products 
ORDER BY stock_quantity ASC 
LIMIT 10;
```

---

## ✅ CRITÉRIOS DE SUCESSO

O sistema está funcionando corretamente se:

1. ✅ Todas as 3 formas de pagamento funcionam
2. ✅ Split 70/30 é calculado corretamente
3. ✅ Estoque é baixado automaticamente
4. ✅ Webhooks são recebidos e processados
5. ✅ QR Code PIX é gerado
6. ✅ Cartão é processado via Stripe Elements
7. ✅ Comissões multi-nível são calculadas
8. ✅ Validações de estoque funcionam
9. ✅ Erros são tratados adequadamente
10. ✅ Dados são persistidos corretamente no banco

---

## 🚀 PRÓXIMOS PASSOS

Após validar todos os testes:

1. **Configurar Produção:**
   - Trocar chaves Test para Live no Stripe
   - Configurar webhook em produção
   - Testar fluxo completo em produção

2. **Monitoramento:**
   - Configurar alertas para falhas de webhook
   - Monitorar taxa de sucesso de pagamentos
   - Acompanhar comissões calculadas

3. **Otimizações:**
   - Adicionar retry para webhooks falhados
   - Implementar cache para consultas frequentes
   - Adicionar analytics de conversão

---

**Data:** 24 de Novembro de 2024  
**Versão:** 1.0  
**Status:** ✅ Pronto para teste
