import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface CommissionLevel {
  level: number;
  name: string;
  percentage: number;
  type: 'percentage' | 'fixed';
}

interface CommissionSettings {
  levels: CommissionLevel[];
  company_retention: number;
  calculation_method: 'cascade' | 'fixed_base';
  holding_period_days: number;
}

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

    const { order_id } = await req.json();
    console.log('Calculating commission for order:', order_id);

    // Get order details
    const { data: order, error: orderError } = await supabaseClient
      .from('orders')
      .select('*, reseller:resellers(*), company:companies(*)')
      .eq('id', order_id)
      .single();

    if (orderError) throw orderError;
    if (!order) throw new Error('Order not found');

    console.log('Order found:', order.order_number);

    const commissionSettings: CommissionSettings = order.company.commission_settings;
    const splits = [];
    
    let currentReseller = order.reseller;
    let level = 1;
    let remainingAmount = order.total_amount;

    // Calculate commissions for each level in the hierarchy
    while (currentReseller && level <= 10) {
      const levelConfig = commissionSettings.levels.find(l => l.level === level);
      
      if (!levelConfig) break;

      let commissionAmount = 0;
      
      if (commissionSettings.calculation_method === 'cascade') {
        // Cascade: each level gets % of remaining amount
        commissionAmount = (remainingAmount * levelConfig.percentage) / 100;
        remainingAmount -= commissionAmount;
      } else {
        // Fixed base: all levels get % of original amount
        commissionAmount = (order.total_amount * levelConfig.percentage) / 100;
      }

      // Calculate release date based on holding period
      const releaseDate = new Date();
      releaseDate.setDate(releaseDate.getDate() + commissionSettings.holding_period_days);

      splits.push({
        order_id: order.id,
        reseller_id: currentReseller.id,
        level: level,
        percentage: levelConfig.percentage,
        amount: commissionAmount,
        status: 'pending',
      });

      console.log(`Level ${level}: ${currentReseller.full_name} = R$ ${commissionAmount.toFixed(2)}`);

      // Create transaction record
      await supabaseClient.from('transactions').insert({
        order_id: order.id,
        reseller_id: currentReseller.id,
        type: 'commission',
        amount: commissionAmount,
        net_amount: commissionAmount,
        description: `Comissão nível ${level} - Pedido ${order.order_number}`,
        status: 'completed',
      });

      // Update reseller's pending balance
      await supabaseClient
        .from('resellers')
        .update({
          pending_balance: currentReseller.pending_balance + commissionAmount,
          total_sales: currentReseller.total_sales + (level === 1 ? order.total_amount : 0),
        })
        .eq('id', currentReseller.id);

      // Schedule balance release
      await supabaseClient.from('scheduled_releases').insert({
        reseller_id: currentReseller.id,
        amount: commissionAmount,
        scheduled_for: releaseDate.toISOString(),
        status: 'pending',
      });

      // Move up the hierarchy
      if (currentReseller.sponsor_id) {
        const { data: sponsor } = await supabaseClient
          .from('resellers')
          .select('*')
          .eq('id', currentReseller.sponsor_id)
          .single();
        
        currentReseller = sponsor;
        level++;
      } else {
        break;
      }
    }

    // Insert commission splits
    const { error: splitError } = await supabaseClient
      .from('commission_splits')
      .insert(splits);

    if (splitError) throw splitError;

    // Update order with commission data
    await supabaseClient
      .from('orders')
      .update({ commission_data: splits })
      .eq('id', order_id);

    // Send notification to direct reseller
    await supabaseClient.from('notifications').insert({
      reseller_id: order.reseller.id,
      type: 'new_sale',
      title: 'Nova Venda Realizada! 🎉',
      message: `Parabéns! Você realizou uma venda de R$ ${order.total_amount.toFixed(2)}. Sua comissão de R$ ${splits[0]?.amount.toFixed(2)} será liberada em breve.`,
      data: { order_id: order.id, order_number: order.order_number },
    });

    console.log('Commission calculation completed successfully');

    return new Response(
      JSON.stringify({ 
        success: true, 
        splits,
        total_distributed: splits.reduce((sum, s) => sum + s.amount, 0),
        company_retention: remainingAmount,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error calculating commission:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});