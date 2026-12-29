# Plano Anual 2027

Sistema de planejamento anual de aquisições e serviços com arquitetura em 3 camadas:

1. **Front-end (`src/`)**: React 18, TypeScript, Vite, Tailwind CSS, shadcn/ui e TanStack React Query.
2. **Back-end Node.js (`server/` e `api/`)**: Express, TypeScript, Zod, JWT (`cookie-parser`), cache em memória com TTL, fila serializada de escrita e detecção automática de proxy corporativo (`undici`).
3. **Banco de Dados (`database/google-sheets/`)**: Google Planilhas (13 abas) via Apps Script Bridge (`google_apps_script.js`) ou Google Sheets API v4 (`googleapis` + Service Account).

## Estrutura de Pastas

```text
├── api/                         # Entrada Serverless (Vercel)
├── database/google-sheets/      # Script Apps Script e documentação da planilha
├── public/                      # Arquivos estáticos e dicionários públicos
├── server/                      # Back-end Node.js (Express + Repositório Sheets)
│   ├── repositories/
│   └── routes/
└── src/                         # Front-end React + Vite
    ├── app/                     # Entrada da aplicação e rotas
    ├── components/              # Componentes comuns, tabelas, formulários e painéis
    ├── hooks/                   # Hooks React
    ├── lib/                     # Cliente API, regras de negócio e utilitários
    ├── pages/                   # Páginas principais
    ├── test/                    # Testes unitários (Vitest)
    └── types/                   # Tipagens TypeScript
```

## Scripts Principais

```powershell
# Desenvolvimento integrado (API Node.js na porta 3001 + Vite na porta 8080)
npm run dev

# Apenas Front-end ou apenas Back-end
npm run dev:client
npm run dev:server

# Build de produção
npm run build
npm run build:server

# Verificações
npx tsc --noEmit
npm run lint
npm test
```

Consulte `.env.example` para configurar as variáveis de ambiente.
