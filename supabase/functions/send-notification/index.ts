import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface NotificationPayload {
  company_id?: string;
  reseller_id?: string;
  title: string;
  message: string;
  type: string;
  data?: any;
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

    const payload: NotificationPayload = await req.json();
    console.log('Sending notification:', payload);

    // Validate required fields
    if (!payload.title || !payload.message || !payload.type) {
      throw new Error('Missing required fields: title, message, type');
    }

    if (!payload.company_id && !payload.reseller_id) {
      throw new Error('Either company_id or reseller_id must be provided');
    }

    // Insert notification
    const { data, error } = await supabaseClient
      .from('notifications')
      .insert({
        company_id: payload.company_id || null,
        reseller_id: payload.reseller_id || null,
        title: payload.title,
        message: payload.message,
        type: payload.type,
        data: payload.data || {},
      })
      .select()
      .single();

    if (error) throw error;

    console.log('Notification sent successfully:', data.id);

    return new Response(
      JSON.stringify({ 
        success: true,
        notification: data,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Error sending notification:', error);
    const errorMessage = error instanceof Error ? error.message : 'Unknown error';
    return new Response(
      JSON.stringify({ error: errorMessage }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' }, status: 400 }
    );
  }
});
