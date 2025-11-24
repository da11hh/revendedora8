# Guia de Integração - UP Vendas Clone

## Integrações de Pagamento

### 1. Stripe (Recomendado)

#### Configuração Inicial

1. Criar conta no [Stripe](https://stripe.com)
2. Ativar Stripe Connect para marketplace
3. Obter credenciais da API

#### Credenciais Necessárias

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
    "statement_descriptor": "NOME DA EMPRESA"
  }
}
```

#### Implementação

```typescript
import Stripe from 'stripe';

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: '2023-10-16',
});

// Criar conta conectada para revendedor
async function createConnectedAccount(reseller: Reseller) {
  const account = await stripe.accounts.create({
    type: 'express',
    country: 'BR',
    email: reseller.email,
    capabilities: {
      card_payments: { requested: true },
      transfers: { requested: true },
    },
  });
  
  return account.id;
}

// Criar pagamento com split
async function createPaymentWithSplit(order: Order, splits: CommissionSplit[]) {
  const transferData = splits.map(split => ({
    destination: split.reseller_stripe_account_id,
    amount: Math.round(split.amount * 100),
  }));

  const paymentIntent = await stripe.paymentIntents.create({
    amount: Math.round(order.total_amount * 100),
    currency: 'brl',
    payment_method_types: ['card'],
    transfer_data: transferData,
    metadata: {
      order_id: order.id,
    },
  });

  return paymentIntent;
}
```

### 2. Mercado Pago

#### Configuração

1. Criar aplicativo no [Mercado Pago Developers](https://developers.mercadopago.com.br)
2. Ativar Marketplace (Split de Pagamentos)
3. Obter Access Token

#### Credenciais

```json
{
  "gateway": "mercadopago",
  "credentials": {
    "access_token": "APP_USR-xxxxx",
    "public_key": "APP_USR-xxxxx"
  }
}
```

#### Implementação

```typescript
import { MercadoPagoConfig, Payment } from 'mercadopago';

const client = new MercadoPagoConfig({
  accessToken: process.env.MP_ACCESS_TOKEN!,
});

const payment = new Payment(client);

// Criar pagamento com split
async function createSplitPayment(order: Order, splits: CommissionSplit[]) {
  const applicationFee = splits.reduce((sum, s) => sum + s.amount, 0);

  const response = await payment.create({
    body: {
      transaction_amount: order.total_amount,
      description: `Pedido ${order.order_number}`,
      payment_method_id: 'pix',
      payer: {
        email: order.customer_email,
      },
      application_fee: applicationFee,
      split_payments: splits.map(split => ({
        amount: split.amount,
        receiver_id: split.reseller_mp_account_id,
      })),
    },
  });

  return response;
}
```

### 3. PagSeguro

#### Configuração

1. Criar conta PagSeguro Business
2. Ativar Split de Pagamentos
3. Gerar Token de Integração

#### Credenciais

```json
{
  "gateway": "pagseguro",
  "credentials": {
    "email": "contato@empresa.com.br",
    "token": "xxxxx"
  }
}
```

### 4. Asaas

#### Configuração

1. Criar conta no [Asaas](https://www.asaas.com)
2. Ativar funcionalidade de Split
3. Gerar API Key

#### Credenciais

```json
{
  "gateway": "asaas",
  "credentials": {
    "api_key": "$aact_xxxxx"
  }
}
```

## Integração com Correios (Frete)

### Cálculo de Frete

```typescript
interface ShippingData {
  origin_zip: string;
  destination_zip: string;
  weight: number; // gramas
  length: number; // cm
  height: number; // cm
  width: number; // cm
}

async function calculateShipping(data: ShippingData): Promise<number> {
  // Integração com API dos Correios
  // ou serviço terceiro como Melhor Envio
  
  const response = await fetch('https://api.melhorenvio.com.br/v2/calculate', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.MELHOR_ENVIO_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      from: { postal_code: data.origin_zip },
      to: { postal_code: data.destination_zip },
      package: {
        weight: data.weight / 1000, // kg
        height: data.height,
        width: data.width,
        length: data.length,
      },
    }),
  });

  const result = await response.json();
  return result.price;
}
```

## Integração com Nota Fiscal

### Opções de Integração

1. **NFe.io**
2. **eNotas**
3. **Focus NFe**
4. **Bling**

### Exemplo com NFe.io

```typescript
async function issueInvoice(order: Order): Promise<string> {
  const response = await fetch('https://api.nfe.io/v1/invoices', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.NFE_IO_API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      items: order.items.map(item => ({
        description: item.product_name,
        quantity: item.quantity,
        unitPrice: item.unit_price,
      })),
      customer: {
        name: order.customer_name,
        email: order.customer_email,
        cpf: order.customer_cpf,
      },
    }),
  });

  const result = await response.json();
  return result.invoice_number;
}
```

## Integração com E-mail

### Opções

1. **Resend** (Recomendado)
2. **SendGrid**
3. **Amazon SES**
4. **Mailgun**

### Exemplo com Resend

```typescript
import { Resend } from 'resend';

const resend = new Resend(process.env.RESEND_API_KEY);

async function sendOrderConfirmation(order: Order) {
  await resend.emails.send({
    from: 'noreply@upvendas.app',
    to: order.customer_email,
    subject: `Pedido ${order.order_number} confirmado!`,
    html: `
      <h1>Pedido Confirmado</h1>
      <p>Olá ${order.customer_name},</p>
      <p>Seu pedido foi confirmado e está sendo processado.</p>
      <p>Número do pedido: <strong>${order.order_number}</strong></p>
      <p>Total: R$ ${order.total_amount.toFixed(2)}</p>
    `,
  });
}
```

## Integração com WhatsApp Business API

### Configuração

1. Criar conta no Meta Business
2. Configurar WhatsApp Business API
3. Obter Access Token

### Envio de Mensagens

```typescript
async function sendWhatsAppMessage(
  to: string,
  message: string
): Promise<void> {
  await fetch('https://graph.facebook.com/v17.0/PHONE_NUMBER_ID/messages', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${process.env.WHATSAPP_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      messaging_product: 'whatsapp',
      to: to,
      type: 'text',
      text: { body: message },
    }),
  });
}

// Notificar novo pedido
async function notifyNewOrder(reseller: Reseller, order: Order) {
  const message = `
🎉 Nova venda realizada!

Pedido: ${order.order_number}
Valor: R$ ${order.total_amount.toFixed(2)}
Cliente: ${order.customer_name}

Acesse o app para mais detalhes.
  `.trim();

  await sendWhatsAppMessage(reseller.phone, message);
}
```

## Integração com Google Analytics

```typescript
// Google Analytics 4
declare global {
  interface Window {
    gtag: (...args: any[]) => void;
  }
}

export function trackEvent(
  eventName: string,
  parameters?: Record<string, any>
) {
  if (typeof window !== 'undefined' && window.gtag) {
    window.gtag('event', eventName, parameters);
  }
}

// Rastrear venda
export function trackPurchase(order: Order) {
  trackEvent('purchase', {
    transaction_id: order.order_number,
    value: order.total_amount,
    currency: 'BRL',
    items: order.items.map(item => ({
      item_id: item.product_sku,
      item_name: item.product_name,
      quantity: item.quantity,
      price: item.unit_price,
    })),
  });
}
```

## Webhooks

### Configuração de Webhooks

Crie endpoints para receber notificações dos gateways:

```typescript
// Webhook do Stripe
app.post('/webhooks/stripe', async (req, res) => {
  const sig = req.headers['stripe-signature'];
  
  try {
    const event = stripe.webhooks.constructEvent(
      req.body,
      sig,
      process.env.STRIPE_WEBHOOK_SECRET!
    );

    switch (event.type) {
      case 'payment_intent.succeeded':
        await handlePaymentSuccess(event.data.object);
        break;
      case 'payment_intent.payment_failed':
        await handlePaymentFailure(event.data.object);
        break;
    }

    res.json({ received: true });
  } catch (err) {
    res.status(400).send(`Webhook Error: ${err.message}`);
  }
});
```

## Variáveis de Ambiente Necessárias

```env
# Supabase (já configurado automaticamente)
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Payment Gateways
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
MERCADOPAGO_ACCESS_TOKEN=
PAGSEGURO_TOKEN=
ASAAS_API_KEY=

# Shipping
MELHOR_ENVIO_TOKEN=

# Email
RESEND_API_KEY=

# SMS/WhatsApp
WHATSAPP_TOKEN=
WHATSAPP_PHONE_NUMBER_ID=

# Invoice
NFE_IO_API_KEY=

# Analytics
GOOGLE_ANALYTICS_ID=
```

## Testes

### Ambiente de Sandbox

Todos os gateways possuem ambiente de testes:

- **Stripe**: Use cartões de teste
- **Mercado Pago**: Conta de teste
- **PagSeguro**: Sandbox
- **Asaas**: Modo homologação

### Cartões de Teste (Stripe)

- Sucesso: 4242 4242 4242 4242
- Falha: 4000 0000 0000 0002
- Requer autenticação: 4000 0027 6000 3184

## Suporte

Para dúvidas sobre integrações:
- Documentação dos gateways
- Suporte técnico da plataforma
- Comunidade de desenvolvedores