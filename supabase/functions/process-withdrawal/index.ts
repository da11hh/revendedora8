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

    const { amount, bank_account } = await req.json();

    // Get authenticated user
    const { data: { user }, error: userError } = await supabaseClient.auth.getUser();
    if (userError || !user) throw new Error('Unauthorized');

    console.log('Processing withdrawal request for user:', user.id);

    // Get reseller data
    const { data: reseller, error: resellerError } = await supabaseClient
      .from('resellers')
      .select('*, company:companies(*)')
      .eq('user_id', user.id)
      .single();

    if (resellerError) throw resellerError;
    if (!reseller) throw new Error('Reseller not found');

    // Validations
    if (amount < reseller.company.minimum_withdrawal) {
      throw new Error(`Valor mínimo para saque: R$ ${reseller.company.minimum_withdrawal.toFixed(2)}`);
    }

    if (amount > reseller.available_balance) {
      throw new Error('Saldo insuficiente');
    }

    if (!bank_account || !bank_account.bank_code || !bank_account.account_number) {
      throw new Error('Dados bancários inválidos');
    }

    // Calculate fees
    const feePercentage = reseller.company.withdrawal_fee_percentage || 0;
    const feeFixed = reseller.company.withdrawal_fee_fixed || 0;
    const totalFee = (amount * feePercentage / 100) + feeFixed;
    const netAmount = amount - totalFee;

    console.log(`Withdrawal: Amount R$ ${amount}, Fee R$ ${totalFee.toFixed(2)}, Net R$ ${netAmount.toFixed(2)}`);

    // Create withdrawal record
    const { data: withdrawal, error: withdrawalError } = await supabaseClient
      .from('withdrawals')
      .insert({
        reseller_id: reseller.id,
        amount: amount,
        fee: totalFee,
        net_amount: netAmount,
        status: 'pending',
        bank_account: bank_account,
        requested_at: new Date().toISOString(),
      })
      .select()
      .single();

    if (withdrawalError) throw withdrawalError;

    // Debit from available balance
    const { error: updateError } = await supabaseClient
      .from('resellers')
      .update({
        available_balance: reseller.available_balance - amount,
      })
      .eq('id', reseller.id);

    if (updateError) throw updateError;

    // Create transaction record
    await supabaseClient.from('transactions').insert({
      reseller_id: reseller.id,
      type: 'withdrawal',
      amount: amount,
      fee: totalFee,
      net_amount: netAmount,
      description: `Saque solicitado - ${bank_account.bank_name || 'Banco'}`,
      status: 'completed',
    });

    // Send notification
    await supabaseClient.from('notifications').insert({
      reseller_id: reseller.id,
      type: 'withdrawal_requested',
      title: 'Saque Solicitado',
      message: `Seu saque de R$ ${netAmount.toFixed(2)} foi solicitado e está sendo processado.`,
      data: { withdrawal_id: withdrawal.id, amount: netAmount },
    });

    console.log('Withdrawal request created successfully:', withdrawal.id);

    // Here you would integrate with actual payment gateway to process the transfer
    // For now, we'll simulate by updating status to processing
    setTimeout(async () => {
      await supabaseClient
        .from('withdrawals')
        .update({ status: 'processing' })
        .eq('id', withdrawal.id);
    }, 1000);

    return new Response(
      JSON.stringify({ 
        success: true,
        withdrawal: {
          id: withdrawal.id,
          amount: amount,
          fee: totalFee,
          net_amount: netAmount,
          status: withdrawal.status,
        },
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error processing withdrawal:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});