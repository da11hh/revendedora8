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
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    console.log('Starting balance release process...');

    const now = new Date().toISOString();

    // Get all scheduled releases that are ready
    const { data: releases, error: releasesError } = await supabaseClient
      .from('scheduled_releases')
      .select('*, reseller:resellers(*)')
      .eq('status', 'pending')
      .lte('scheduled_for', now);

    if (releasesError) throw releasesError;

    console.log(`Found ${releases?.length || 0} releases to process`);

    let processedCount = 0;
    let totalReleased = 0;

    for (const release of releases || []) {
      try {
        console.log(`Processing release ${release.id} for reseller ${release.reseller.full_name}`);

        // Move balance from pending to available
        const { error: updateError } = await supabaseClient
          .from('resellers')
          .update({
            pending_balance: release.reseller.pending_balance - release.amount,
            available_balance: release.reseller.available_balance + release.amount,
          })
          .eq('id', release.reseller_id);

        if (updateError) throw updateError;

        // Mark release as completed
        const { error: releaseError } = await supabaseClient
          .from('scheduled_releases')
          .update({
            status: 'released',
            released_at: now,
          })
          .eq('id', release.id);

        if (releaseError) throw releaseError;

        // Create transaction record
        await supabaseClient.from('transactions').insert({
          reseller_id: release.reseller_id,
          type: 'credit',
          amount: release.amount,
          net_amount: release.amount,
          description: 'Saldo liberado para saque',
          status: 'completed',
        });

        // Send notification
        await supabaseClient.from('notifications').insert({
          reseller_id: release.reseller_id,
          type: 'balance_released',
          title: 'Saldo Liberado! 💰',
          message: `R$ ${release.amount.toFixed(2)} foi liberado e está disponível para saque.`,
          data: { amount: release.amount },
        });

        processedCount++;
        totalReleased += release.amount;

        console.log(`Released R$ ${release.amount.toFixed(2)} to ${release.reseller.full_name}`);

      } catch (error) {
        console.error(`Error processing release ${release.id}:`, error);
        // Continue with next release even if one fails
      }
    }

    console.log(`Balance release completed. Processed: ${processedCount}, Total: R$ ${totalReleased.toFixed(2)}`);

    return new Response(
      JSON.stringify({ 
        success: true,
        processed: processedCount,
        total_released: totalReleased,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error in release-balance:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});