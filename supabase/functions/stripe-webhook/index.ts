import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, stripe-signature',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY');
    const stripeWebhookSecret = Deno.env.get('STRIPE_WEBHOOK_SECRET');

    if (!stripeSecretKey) {
      throw new Error('STRIPE_SECRET_KEY não configurada');
    }

    if (!stripeWebhookSecret) {
      throw new Error('STRIPE_WEBHOOK_SECRET não configurada');
    }

    const stripe = new Stripe(stripeSecretKey, {
      apiVersion: '2024-11-20.acacia',
      httpClient: Stripe.createFetchHttpClient(),
    });

    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const signature = req.headers.get('stripe-signature');
    if (!signature) {
      throw new Error('Missing stripe-signature header');
    }

    const body = await req.text();
    
    // Verificar assinatura do webhook
    let event: Stripe.Event;
    try {
      event = await stripe.webhooks.constructEventAsync(
        body,
        signature,
        stripeWebhookSecret
      );
    } catch (err) {
      console.error('Webhook signature verification failed:', err);
      return new Response(
        JSON.stringify({ error: 'Webhook signature verification failed' }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
      );
    }

    console.log('Webhook event received:', event.type);

    // Processar eventos do Stripe
    switch (event.type) {
      case 'payment_intent.succeeded': {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        await handlePaymentSuccess(supabaseClient, paymentIntent);
        break;
      }

      case 'payment_intent.payment_failed': {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        await handlePaymentFailed(supabaseClient, paymentIntent);
        break;
      }

      case 'payment_intent.canceled': {
        const paymentIntent = event.data.object as Stripe.PaymentIntent;
        await handlePaymentCanceled(supabaseClient, paymentIntent);
        break;
      }

      default:
        console.log(`Unhandled event type: ${event.type}`);
    }

    return new Response(
      JSON.stringify({ received: true }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Webhook processing error:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});

async function handlePaymentSuccess(supabaseClient: any, paymentIntent: Stripe.PaymentIntent) {
  const saleId = paymentIntent.metadata.sale_id;
  
  if (!saleId) {
    console.error('Missing sale_id in payment intent metadata');
    return;
  }

  console.log('Processing payment success for sale:', saleId);

  // 1. Atualizar venda como confirmada
  const { data: sale, error: updateError } = await supabaseClient
    .from('sales_with_split')
    .update({
      status: 'confirmada',
      paid: true,
      paid_at: new Date().toISOString(),
      gateway_charge_id: paymentIntent.id,
    })
    .eq('id', saleId)
    .select()
    .single();

  if (updateError) {
    console.error('Error updating sale:', updateError);
    throw updateError;
  }

  // 2. Baixar estoque do produto
  try {
    const { error: stockError } = await supabaseClient.rpc('decrement_product_stock', {
      p_product_id: sale.product_id,
      p_quantity: 1,
    });

    if (stockError) {
      console.error('Error decrementing stock:', stockError);
      // Não falhar o pagamento se erro de estoque, apenas logar
    }
  } catch (stockErr) {
    console.error('Stock decrement failed:', stockErr);
  }

  // 3. Chamar calculate-commission para distribuir comissões
  try {
    // Criar um "order" temporário para compatibilidade com calculate-commission
    const { data: order, error: orderError } = await supabaseClient
      .from('orders')
      .insert({
        company_id: sale.company_id,
        reseller_id: sale.reseller_id,
        order_number: `SALE-${sale.id.substring(0, 8)}`,
        status: 'paid',
        payment_status: 'paid',
        payment_method: sale.payment_method,
        subtotal: sale.total_amount,
        discount: 0,
        shipping_cost: 0,
        total_amount: sale.total_amount,
        paid_at: new Date().toISOString(),
        payment_gateway_id: paymentIntent.id,
        created_at: sale.created_at,
      })
      .select()
      .single();

    if (!orderError && order) {
      // Chamar calculate-commission
      const calculateCommissionUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/calculate-commission`;
      const authHeader = `Bearer ${Deno.env.get('SUPABASE_ANON_KEY')}`;
      
      await fetch(calculateCommissionUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': authHeader,
        },
        body: JSON.stringify({ order_id: order.id }),
      });

      console.log('Commission calculation triggered for order:', order.id);
    }
  } catch (commissionErr) {
    console.error('Commission calculation failed:', commissionErr);
    // Não falhar o pagamento se erro na comissão
  }

  console.log('Payment processed successfully for sale:', saleId);
}

async function handlePaymentFailed(supabaseClient: any, paymentIntent: Stripe.PaymentIntent) {
  const saleId = paymentIntent.metadata.sale_id;
  
  if (!saleId) {
    console.error('Missing sale_id in payment intent metadata');
    return;
  }

  console.log('Processing payment failure for sale:', saleId);

  await supabaseClient
    .from('sales_with_split')
    .update({
      status: 'pagamento_falhou',
      paid: false,
    })
    .eq('id', saleId);

  console.log('Payment failure processed for sale:', saleId);
}

async function handlePaymentCanceled(supabaseClient: any, paymentIntent: Stripe.PaymentIntent) {
  const saleId = paymentIntent.metadata.sale_id;
  
  if (!saleId) {
    console.error('Missing sale_id in payment intent metadata');
    return;
  }

  console.log('Processing payment cancellation for sale:', saleId);

  await supabaseClient
    .from('sales_with_split')
    .update({
      status: 'cancelada',
      paid: false,
    })
    .eq('id', saleId);

  console.log('Payment cancellation processed for sale:', saleId);
}
