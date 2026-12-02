-- Adiciona campos aditivos para rastreabilidade persistente de origem em solicitacoes
-- Compatível com registros antigos (permanecem NULL quando não há evidência suficiente)

ALTER TABLE solicitacoes
  ADD COLUMN IF NOT EXISTS tipo_origem text CHECK (tipo_origem IN ('NATIVO', 'TRANSFERIDO')),
  ADD COLUMN IF NOT EXISTS diretoria_origem_id uuid REFERENCES diretorias(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS diretoria_destino_id uuid REFERENCES diretorias(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_solicitacoes_tipo_origem ON solicitacoes(tipo_origem);
CREATE INDEX IF NOT EXISTS idx_solicitacoes_diretoria_origem ON solicitacoes(diretoria_origem_id);
CREATE INDEX IF NOT EXISTS idx_solicitacoes_diretoria_destino ON solicitacoes(diretoria_destino_id);

