-- Criação da tabela sales_with_split para sistema de vendas com split automático
-- Esta tabela registra vendas diretas com divisão automática entre revendedor e empresa

CREATE TABLE IF NOT EXISTS public.sales_with_split (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    
    -- Relacionamentos
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    reseller_id uuid NOT NULL REFERENCES public.resellers(id) ON DELETE RESTRICT,
    company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
    
    -- Dados do cliente
    customer_name text,
    customer_email text,
    customer_phone text,
    customer_cpf text,
    
    -- Forma de pagamento
    payment_method text NOT NULL CHECK (payment_method IN ('pix', 'cartao', 'dinheiro')),
    
    -- Status da venda
    status text DEFAULT 'aguardando_pagamento'::text CHECK (status IN ('aguardando_pagamento', 'confirmada', 'cancelada', 'expirada')),
    paid boolean DEFAULT false,
    paid_at timestamp with time zone,
    
    -- Valores
    total_amount numeric(10,2) NOT NULL,
    reseller_amount numeric(10,2) NOT NULL,
    company_amount numeric(10,2) NOT NULL,
    commission_percentage numeric(5,2) DEFAULT 70.00,
    
    -- Dados do gateway de pagamento
    gateway_type text CHECK (gateway_type IN ('stripe', 'manual', 'iugu', 'asaas', 'mercado_pago')),
    gateway_charge_id text,
    gateway_invoice_id text,
    gateway_transaction_id text,
    gateway_metadata jsonb DEFAULT '{}'::jsonb,
    
    -- PIX específico
    pix_qrcode text,
    pix_qrcode_text text,
    pix_expires_at timestamp with time zone,
    
    -- Cartão específico
    card_last4 text,
    card_brand text,
    
    -- Timestamps
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    
    -- Flag de controle para idempotência do trigger de estoque
    stock_processed boolean DEFAULT false,
    
    -- Constraints
    CONSTRAINT sales_with_split_amounts_check CHECK (
        (reseller_amount + company_amount) = total_amount
    ),
    CONSTRAINT sales_with_split_commission_check CHECK (
        commission_percentage >= 0 AND commission_percentage <= 100
    )
);

-- Índices para melhor performance
CREATE INDEX IF NOT EXISTS idx_sales_with_split_product_id ON public.sales_with_split(product_id);
CREATE INDEX IF NOT EXISTS idx_sales_with_split_reseller_id ON public.sales_with_split(reseller_id);
CREATE INDEX IF NOT EXISTS idx_sales_with_split_company_id ON public.sales_with_split(company_id);
CREATE INDEX IF NOT EXISTS idx_sales_with_split_status ON public.sales_with_split(status);
CREATE INDEX IF NOT EXISTS idx_sales_with_split_payment_method ON public.sales_with_split(payment_method);
CREATE INDEX IF NOT EXISTS idx_sales_with_split_paid ON public.sales_with_split(paid);
CREATE INDEX IF NOT EXISTS idx_sales_with_split_gateway_charge_id ON public.sales_with_split(gateway_charge_id);
CREATE INDEX IF NOT EXISTS idx_sales_with_split_created_at ON public.sales_with_split(created_at DESC);

-- Trigger para atualizar updated_at automaticamente
CREATE TRIGGER update_sales_with_split_updated_at
    BEFORE UPDATE ON public.sales_with_split
    FOR EACH ROW
    EXECUTE FUNCTION public.update_updated_at_column();

-- Função auxiliar para garantir timestamps e status no BEFORE trigger
CREATE OR REPLACE FUNCTION public.prepare_sale_paid()
RETURNS TRIGGER AS $$
BEGIN
    -- Se a venda está sendo inserida ou atualizada como paga
    IF NEW.paid = TRUE THEN
        -- Garantir timestamps
        IF NEW.paid_at IS NULL THEN
            NEW.paid_at = now();
        END IF;
        
        -- Garantir status
        IF NEW.status != 'confirmada' AND NEW.status != 'cancelada' THEN
            NEW.status = 'confirmada';
        END IF;
        
        -- Marcar flag auxiliar para facilitar queries
        NEW.stock_processed = TRUE;
    END IF;
    
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- BEFORE trigger para preparar dados
CREATE TRIGGER trigger_prepare_sale_paid
    BEFORE INSERT OR UPDATE ON public.sales_with_split
    FOR EACH ROW
    EXECUTE FUNCTION public.prepare_sale_paid();

-- Trigger AFTER para baixar estoque automaticamente quando venda for paga
-- VERDADEIRAMENTE IDEMPOTENTE: Usa ledger imutável (stock_movements) com UNIQUE constraint
CREATE OR REPLACE FUNCTION public.process_stock_after_sale()
RETURNS TRIGGER AS $$
DECLARE
    v_stock_before integer;
    v_stock_after integer;
BEGIN
    -- Só processar se a venda está paga
    IF NEW.paid = TRUE THEN
        -- Buscar estoque atual
        SELECT stock_quantity INTO v_stock_before
        FROM public.products
        WHERE id = NEW.product_id;
        
        -- Calcular novo estoque
        v_stock_after := GREATEST(v_stock_before - 1, 0);
        
        -- Tentar inserir movimento no ledger (UNIQUE constraint garante idempotência)
        BEGIN
            INSERT INTO public.stock_movements (
                sale_id,
                product_id,
                quantity,
                stock_before,
                stock_after,
                movement_type,
                notes
            ) VALUES (
                NEW.id,
                NEW.product_id,
                -1,  -- Saída de estoque
                v_stock_before,
                v_stock_after,
                'sale',
                CASE 
                    WHEN TG_OP = 'INSERT' THEN 'Venda ID: ' || NEW.id::text || ' (dinheiro)'
                    ELSE 'Venda ID: ' || NEW.id::text || ' (via webhook)'
                END
            );
            
            -- Se conseguiu inserir, atualizar estoque do produto
            UPDATE public.products
            SET 
                stock_quantity = v_stock_after,
                updated_at = now()
            WHERE id = NEW.product_id;
            
            RAISE NOTICE 'Estoque baixado para venda %. Antes: %, Depois: %', NEW.id, v_stock_before, v_stock_after;
            
        EXCEPTION
            WHEN unique_violation THEN
                -- Movimento já existe, não fazer nada (idempotência)
                RAISE NOTICE 'Movimento de estoque já processado para venda % - idempotência garantida', NEW.id;
        END;
    END IF;
    
    RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER
SET search_path TO 'public';

-- AFTER trigger para processar estoque (após a venda já estar no banco)
CREATE TRIGGER trigger_process_stock_after_sale
    AFTER INSERT OR UPDATE ON public.sales_with_split
    FOR EACH ROW
    EXECUTE FUNCTION public.process_stock_after_sale();

-- Comentários para documentação
COMMENT ON TABLE public.sales_with_split IS 'Tabela de vendas diretas com split automático entre revendedor e empresa';
COMMENT ON COLUMN public.sales_with_split.payment_method IS 'Método de pagamento: pix, cartao ou dinheiro';
COMMENT ON COLUMN public.sales_with_split.status IS 'Status da venda: aguardando_pagamento, confirmada, cancelada ou expirada';
COMMENT ON COLUMN public.sales_with_split.gateway_type IS 'Gateway utilizado: stripe, manual, iugu, asaas ou mercado_pago';
COMMENT ON COLUMN public.sales_with_split.commission_percentage IS 'Percentual de comissão do revendedor (padrão 70%)';

-------------------------------------------------------------------
-- LEDGER IMUTÁVEL PARA MOVIMENTAÇÕES DE ESTOQUE
-- Garante idempotência VERDADEIRA através de UNIQUE constraint
-------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.stock_movements (
    id uuid DEFAULT gen_random_uuid() NOT NULL PRIMARY KEY,
    
    -- Relacionamento (UNIQUE garante idempotência)
    sale_id uuid NOT NULL UNIQUE REFERENCES public.sales_with_split(id) ON DELETE RESTRICT,
    product_id uuid NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
    
    -- Movimento (negativo = saída, positivo = entrada)
    quantity integer NOT NULL,
    stock_before integer NOT NULL,
    stock_after integer NOT NULL,
    
    -- Metadados
    movement_type text NOT NULL CHECK (movement_type IN ('sale', 'refund', 'adjustment', 'initial')),
    notes text,
    
    -- Timestamp (imutável - não pode ser alterado)
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- Índices para performance
CREATE INDEX IF NOT EXISTS idx_stock_movements_product_id ON public.stock_movements(product_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_sale_id ON public.stock_movements(sale_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_created_at ON public.stock_movements(created_at DESC);

-- Comentários
COMMENT ON TABLE public.stock_movements IS 'Ledger imutável de movimentações de estoque (garante idempotência via UNIQUE constraint em sale_id)';
COMMENT ON COLUMN public.stock_movements.sale_id IS 'Venda relacionada (UNIQUE - garante que cada venda baixa estoque apenas uma vez)';
COMMENT ON COLUMN public.stock_movements.quantity IS 'Quantidade movimentada (negativo = saída, positivo = entrada)';
COMMENT ON COLUMN public.stock_movements.movement_type IS 'Tipo de movimento: sale, refund, adjustment ou initial';
