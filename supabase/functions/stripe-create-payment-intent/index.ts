import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import Stripe from 'https://esm.sh/stripe@14.21.0?target=deno';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface CreatePaymentIntentRequest {
  productId: string;
  resellerId: string;
  companyId: string;
  paymentMethod: 'pix' | 'cartao';
  customerData: {
    name?: string;
    email?: string;
    phone?: string;
  };
}

interface SalesTier {
  id: string;
  name: string;
  min_monthly_sales: number;
  max_monthly_sales?: number;
  reseller_percentage: number;
  company_percentage: number;
}

// Função para calcular comissão dinâmica baseada no volume de vendas
function calculateDynamicCommission(
  monthlyVolume: number,
  salesTiers: SalesTier[]
): { resellerPercentage: number; companyPercentage: number; tierName: string } {
  const sortedTiers = [...salesTiers].sort((a, b) => a.min_monthly_sales - b.min_monthly_sales);
  
  let applicableTier: SalesTier | null = null;
  
  for (const tier of sortedTiers) {
    const meetsMinimum = monthlyVolume >= tier.min_monthly_sales;
    const meetsMaximum = tier.max_monthly_sales === undefined || monthlyVolume < tier.max_monthly_sales;
    
    if (meetsMinimum && meetsMaximum) {
      applicableTier = tier;
      break;
    }
  }
  
  if (!applicableTier && sortedTiers.length > 0) {
    applicableTier = sortedTiers[sortedTiers.length - 1];
  }
  
  if (applicableTier) {
    return {
      resellerPercentage: applicableTier.reseller_percentage,
      companyPercentage: applicableTier.company_percentage,
      tierName: applicableTier.name,
    };
  }
  
  return { resellerPercentage: 70, companyPercentage: 30, tierName: 'Padrão' };
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    const stripeSecretKey = Deno.env.get('STRIPE_SECRET_KEY');
    if (!stripeSecretKey) {
      throw new Error('STRIPE_SECRET_KEY não configurada');
    }

    const stripe = new Stripe(stripeSecretKey, {
      apiVersion: '2024-11-20.acacia',
      httpClient: Stripe.createFetchHttpClient(),
    });

    const requestData: CreatePaymentIntentRequest = await req.json();
    console.log('Creating payment intent:', requestData);

    // 1. Buscar produto
    const { data: product, error: productError } = await supabaseClient
      .from('products')
      .select('*')
      .eq('id', requestData.productId)
      .single();

    if (productError || !product) {
      throw new Error('Produto não encontrado');
    }

    // 2. Verificar estoque
    if (product.stock <= 0) {
      throw new Error('Produto sem estoque disponível');
    }

    // 3. Calcular volume de vendas mensal do revendedor
    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    
    const { data: monthlySales, error: salesError } = await supabaseClient
      .from('sales_with_split')
      .select('total_amount')
      .eq('reseller_id', requestData.resellerId)
      .eq('paid', true)
      .gte('created_at', startOfMonth.toISOString());
    
    const monthlyVolume = monthlySales?.reduce((sum, sale) => sum + (sale.total_amount || 0), 0) || 0;
    console.log(`Volume mensal do revendedor ${requestData.resellerId}: R$ ${monthlyVolume}`);

    // 4. Buscar configuração de comissões dinâmicas do banco de dados
    const { data: config, error: configError } = await supabaseClient
      .from('commission_config')
      .select('*')
      .eq('id', 'default')
      .single();

    if (configError) {
      console.log('Configuração de comissões não encontrada, usando padrão 70/30');
    }

    const useDynamicTiers = config?.use_dynamic_tiers || false;
    const configuredTiers: SalesTier[] = config?.sales_tiers || [];

    // Faixas padrão caso não haja configuração
    const defaultTiers: SalesTier[] = [
      {
        id: '1',
        name: 'Iniciante',
        min_monthly_sales: 0,
        max_monthly_sales: 2000,
        reseller_percentage: 65,
        company_percentage: 35,
      },
      {
        id: '2',
        name: 'Bronze',
        min_monthly_sales: 2000,
        max_monthly_sales: 4500,
        reseller_percentage: 70,
        company_percentage: 30,
      },
      {
        id: '3',
        name: 'Prata',
        min_monthly_sales: 4500,
        max_monthly_sales: 10000,
        reseller_percentage: 75,
        company_percentage: 25,
      },
      {
        id: '4',
        name: 'Ouro',
        min_monthly_sales: 10000,
        reseller_percentage: 80,
        company_percentage: 20,
      },
    ];

    const tiersToUse = configuredTiers.length > 0 ? configuredTiers : defaultTiers;

    // 5. Calcular split baseado em comissões dinâmicas ou padrão
    let resellerPercentage = 70;
    let companyPercentage = 30;
    let tierName = 'Padrão';

    if (useDynamicTiers) {
      const commission = calculateDynamicCommission(monthlyVolume, tiersToUse);
      resellerPercentage = commission.resellerPercentage;
      companyPercentage = commission.companyPercentage;
      tierName = commission.tierName;
      console.log(`Aplicando faixa "${tierName}": ${resellerPercentage}% revendedor / ${companyPercentage}% empresa (Volume mensal: R$ ${monthlyVolume})`);
    } else {
      console.log(`Usando split padrão: ${resellerPercentage}% revendedor / ${companyPercentage}% empresa`);
    }

    const totalAmountCents = Math.round(product.price * 100);
    const resellerAmountCents = Math.round(totalAmountCents * (resellerPercentage / 100));
    const companyAmountCents = totalAmountCents - resellerAmountCents;

    // 6. Criar registro de venda pendente
    const { data: sale, error: saleError } = await supabaseClient
      .from('sales_with_split')
      .insert({
        product_id: requestData.productId,
        reseller_id: requestData.resellerId,
        company_id: requestData.companyId,
        payment_method: requestData.paymentMethod,
        status: 'aguardando_pagamento',
        total_amount: product.price,
        reseller_amount: resellerAmountCents / 100,
        company_amount: companyAmountCents / 100,
        commission_percentage: resellerPercentage,
        paid: false,
        gateway_type: 'stripe',
        customer_name: requestData.customerData.name,
        customer_email: requestData.customerData.email,
        customer_phone: requestData.customerData.phone,
      })
      .select()
      .single();

    if (saleError) {
      console.error('Erro ao criar venda:', saleError);
      throw new Error(`Erro ao criar venda: ${saleError.message}`);
    }

    // 7. Criar Payment Intent no Stripe
    const paymentIntentParams: Stripe.PaymentIntentCreateParams = {
      amount: totalAmountCents,
      currency: 'brl',
      payment_method_types: requestData.paymentMethod === 'pix' ? ['pix'] : ['card'],
      metadata: {
        sale_id: sale.id,
        product_id: requestData.productId,
        reseller_id: requestData.resellerId,
        company_id: requestData.companyId,
        reseller_amount_cents: resellerAmountCents.toString(),
        company_amount_cents: companyAmountCents.toString(),
      },
      description: `Venda: ${product.description} - REF: ${product.reference}`,
    };

    // Para PIX brasileiro
    if (requestData.paymentMethod === 'pix') {
      paymentIntentParams.payment_method_options = {
        pix: {
          expires_after_seconds: 3600, // 1 hora
        },
      };
    }

    const paymentIntent = await stripe.paymentIntents.create(paymentIntentParams);

    // 6. Atualizar venda com payment_intent_id
    await supabaseClient
      .from('sales_with_split')
      .update({
        gateway_charge_id: paymentIntent.id,
      })
      .eq('id', sale.id);

    console.log('Payment intent created:', paymentIntent.id);

    // 7. Para PIX, extrair QR code da próxima ação
    let pixQrCode = null;
    let pixQrCodeText = null;

    if (requestData.paymentMethod === 'pix' && paymentIntent.next_action?.pix_display_qr_code) {
      const qrCodeData = paymentIntent.next_action.pix_display_qr_code;
      pixQrCode = qrCodeData.image_url_png;
      pixQrCodeText = qrCodeData.data;

      // Atualizar venda com dados do PIX
      await supabaseClient
        .from('sales_with_split')
        .update({
          pix_qrcode: pixQrCode,
          pix_qrcode_text: pixQrCodeText,
          pix_expires_at: new Date(Date.now() + 3600 * 1000).toISOString(),
        })
        .eq('id', sale.id);
    }

    return new Response(
      JSON.stringify({
        success: true,
        saleId: sale.id,
        paymentIntentId: paymentIntent.id,
        clientSecret: paymentIntent.client_secret,
        amount: product.price,
        ...(requestData.paymentMethod === 'pix' && {
          pix: {
            qrcodeUrl: pixQrCode,
            qrcodeText: pixQrCodeText,
            expiresAt: new Date(Date.now() + 3600 * 1000).toISOString(),
          },
        }),
        split: {
          total: product.price,
          resellerAmount: resellerAmountCents / 100,
          companyAmount: companyAmountCents / 100,
          resellerPercentage: 70,
        },
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error creating payment intent:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});
