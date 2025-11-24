import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabaseClient = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_ANON_KEY') ?? '',
      {
        global: {
          headers: { Authorization: req.headers.get('Authorization')! },
        },
      }
    );

    const { 
      products, 
      discount_percentage = 0,
      custom_message,
      validity_hours = 168, // 7 days default
      max_uses = 1,
    } = await req.json();

    // Get authenticated user
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser();
    if (userError || !user) throw new Error('Unauthorized');

    console.log('Creating payment link for user:', user.id);

    // Get reseller data
    const { data: reseller, error: resellerError } = await supabaseClient
      .from('resellers')
      .select('*, company:companies(*)')
      .eq('user_id', user.id)
      .single();

    if (resellerError) throw resellerError;
    if (!reseller) throw new Error('Reseller not found');

    // Validate products
    if (!products || !Array.isArray(products) || products.length === 0) {
      throw new Error('Produtos são obrigatórios');
    }

    // Get product details and calculate total
    let totalAmount = 0;
    const enrichedProducts = [];

    for (const item of products) {
      const { data: product, error: productError } = await supabaseClient
        .from('products')
        .select('*')
        .eq('id', item.product_id)
        .eq('company_id', reseller.company_id)
        .single();

      if (productError) throw productError;
      if (!product) throw new Error(`Produto não encontrado: ${item.product_id}`);

      const itemTotal = product.price * item.quantity;
      totalAmount += itemTotal;

      enrichedProducts.push({
        product_id: product.id,
        name: product.name,
        sku: product.sku,
        image: product.images?.[0] || null,
        price: product.price,
        quantity: item.quantity,
        total: itemTotal,
      });
    }

    // Apply discount
    if (discount_percentage > 0) {
      totalAmount = totalAmount * (1 - discount_percentage / 100);
    }

    // Calculate expiration
    const expiresAt = new Date();
    expiresAt.setHours(expiresAt.getHours() + validity_hours);

    // Generate unique token using database function
    const { data: tokenData } = await supabaseClient.rpc('generate_payment_link_token');
    const linkToken = tokenData || Math.random().toString(36).substring(2, 14).toUpperCase();

    // Create payment link
    const { data: paymentLink, error: linkError } = await supabaseClient
      .from('payment_links')
      .insert({
        reseller_id: reseller.id,
        company_id: reseller.company_id,
        link_token: linkToken,
        products: enrichedProducts,
        total_amount: totalAmount,
        discount_percentage: discount_percentage,
        custom_message: custom_message,
        expires_at: expiresAt.toISOString(),
        max_uses: max_uses,
        current_uses: 0,
        status: 'active',
      })
      .select()
      .single();

    if (linkError) throw linkError;

    // Generate the full URL
    const baseUrl = Deno.env.get('SUPABASE_URL')?.replace('/v1', '') || 'https://your-domain.com';
    const linkUrl = `${baseUrl}/pay/${linkToken}`;

    console.log('Payment link created:', linkToken);

    // Create notification
    await supabaseClient.from('notifications').insert({
      reseller_id: reseller.id,
      type: 'payment_link_created',
      title: 'Link de Pagamento Criado',
      message: `Seu link de pagamento no valor de R$ ${totalAmount.toFixed(2)} foi criado com sucesso.`,
      data: { payment_link_id: paymentLink.id, link_url: linkUrl },
    });

    return new Response(
      JSON.stringify({ 
        success: true,
        payment_link: {
          id: paymentLink.id,
          token: linkToken,
          url: linkUrl,
          total_amount: totalAmount,
          products: enrichedProducts,
          expires_at: expiresAt,
          max_uses: max_uses,
        },
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error creating payment link:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});