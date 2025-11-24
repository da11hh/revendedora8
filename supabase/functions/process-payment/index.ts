import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface PaymentData {
  payment_link_token?: string;
  products?: Array<{
    product_id: string;
    quantity: number;
  }>;
  customer: {
    full_name: string;
    email?: string;
    phone?: string;
    cpf?: string;
  };
  shipping_address: {
    zip_code: string;
    street: string;
    number: string;
    complement?: string;
    neighborhood: string;
    city: string;
    state: string;
  };
  payment_method: string;
  payment_data: any;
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

    const paymentData: PaymentData = await req.json();
    console.log('Processing payment...');

    let resellerId: string;
    let companyId: string;
    let products: any[];
    let totalAmount = 0;
    let discount = 0;

    // Check if it's from a payment link
    if (paymentData.payment_link_token) {
      const { data: paymentLink, error: linkError } = await supabaseClient
        .from('payment_links')
        .select('*, reseller:resellers(*)')
        .eq('link_token', paymentData.payment_link_token)
        .eq('status', 'active')
        .single();

      if (linkError) throw linkError;
      if (!paymentLink) throw new Error('Link de pagamento inválido ou expirado');

      // Check expiration
      if (paymentLink.expires_at && new Date(paymentLink.expires_at) < new Date()) {
        throw new Error('Link de pagamento expirado');
      }

      // Check usage limit
      if (paymentLink.current_uses >= paymentLink.max_uses) {
        throw new Error('Link de pagamento já foi utilizado');
      }

      resellerId = paymentLink.reseller_id;
      companyId = paymentLink.company_id;
      products = paymentLink.products;
      totalAmount = paymentLink.total_amount;
      discount = totalAmount * (paymentLink.discount_percentage / 100);

      // Update payment link usage
      await supabaseClient
        .from('payment_links')
        .update({
          current_uses: paymentLink.current_uses + 1,
          status: paymentLink.current_uses + 1 >= paymentLink.max_uses ? 'used' : 'active',
        })
        .eq('id', paymentLink.id);

    } else if (paymentData.products) {
      // Direct purchase (not from payment link)
      // This would need reseller_id passed or determined from store URL
      throw new Error('Compra direta ainda não implementada');
    } else {
      throw new Error('Dados de pagamento inválidos');
    }

    // Get or create customer
    let customerId: string;
    const { data: existingCustomer } = await supabaseClient
      .from('customers')
      .select('*')
      .eq('company_id', companyId)
      .eq('email', paymentData.customer.email)
      .single();

    if (existingCustomer) {
      customerId = existingCustomer.id;
    } else {
      const { data: newCustomer, error: customerError } = await supabaseClient
        .from('customers')
        .insert({
          company_id: companyId,
          full_name: paymentData.customer.full_name,
          email: paymentData.customer.email,
          phone: paymentData.customer.phone,
          cpf: paymentData.customer.cpf,
          addresses: [paymentData.shipping_address],
        })
        .select()
        .single();

      if (customerError) throw customerError;
      customerId = newCustomer.id;
    }

    // Generate order number
    const { data: orderNumber } = await supabaseClient.rpc('generate_order_number');

    // Calculate subtotal
    const subtotal = products.reduce((sum, p) => sum + (p.price * p.quantity), 0);
    const shippingCost = 0; // Would be calculated based on shipping address

    // Create order
    const { data: order, error: orderError } = await supabaseClient
      .from('orders')
      .insert({
        company_id: companyId,
        reseller_id: resellerId,
        customer_id: customerId,
        order_number: orderNumber,
        status: 'pending',
        payment_status: 'pending',
        payment_method: paymentData.payment_method,
        subtotal: subtotal,
        discount: discount,
        shipping_cost: shippingCost,
        total_amount: totalAmount,
        shipping_address: paymentData.shipping_address,
        ip_address: req.headers.get('x-forwarded-for') || 'unknown',
        user_agent: req.headers.get('user-agent'),
      })
      .select()
      .single();

    if (orderError) throw orderError;

    console.log('Order created:', order.order_number);

    // Create order items
    const orderItems = products.map(p => ({
      order_id: order.id,
      product_id: p.product_id,
      product_name: p.name,
      product_sku: p.sku,
      product_image: p.image,
      quantity: p.quantity,
      unit_price: p.price,
      total: p.price * p.quantity,
    }));

    const { error: itemsError } = await supabaseClient
      .from('order_items')
      .insert(orderItems);

    if (itemsError) throw itemsError;

    // Here you would integrate with payment gateway (Stripe, Mercado Pago, etc)
    // For simulation purposes, we'll mark as paid
    const paymentSuccess = true; // Replace with actual gateway response

    if (paymentSuccess) {
      // Update order status
      await supabaseClient
        .from('orders')
        .update({
          payment_status: 'paid',
          status: 'paid',
          paid_at: new Date().toISOString(),
          payment_gateway_id: 'SIMULATED_' + Math.random().toString(36).substring(7),
        })
        .eq('id', order.id);

      // Calculate and distribute commissions
      const calculateCommissionUrl = `${Deno.env.get('SUPABASE_URL')}/functions/v1/calculate-commission`;
      await fetch(calculateCommissionUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': req.headers.get('Authorization') || '',
        },
        body: JSON.stringify({ order_id: order.id }),
      });

      console.log('Payment processed successfully');

      return new Response(
        JSON.stringify({ 
          success: true,
          order: {
            id: order.id,
            order_number: order.order_number,
            total_amount: totalAmount,
            status: 'paid',
          },
        }),
        { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    } else {
      throw new Error('Pagamento recusado');
    }

  } catch (error) {
    console.error('Error processing payment:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});