# VagaSync

Plataforma para gerenciamento de estacionamentos e consulta da disponibilidade de vagas, organizada em microsserviços.

## Requisitos

- Node.js 22 ou superior (para desenvolvimento fora do Docker)
- Docker Desktop com Docker Compose
- Projeto no Firebase com o provedor de login por e-mail/senha habilitado

## Configuração do Firebase

1. No Firebase Console, crie/seleciona um projeto e habilite **Authentication > Sign-in method > Email/Password**.
2. Em **Configurações do projeto > Geral**, copie a configuração do app Web para `frontend/firebase-config.js`.
3. Em **Contas de serviço**, gere uma chave privada para o Firebase Admin SDK.
4. Copie `.env.example` para `.env`, informe o ID do projeto em `FIREBASE_PROJECT_ID` e coloque o JSON completo da conta de serviço em uma única linha na variável `FIREBASE_SERVICE_ACCOUNT`.
5. Não publique nem versione `.env` ou a chave privada. O `.env` já está no `.gitignore`.

O frontend permite criar uma conta e entrar com e-mail/senha. O Firebase emite um ID token JWT; os dois serviços validam assinatura, expiração e projeto desse token antes de atender rotas de negócio. A documentação Swagger e `/health` permanecem públicas.

## Executar localmente

Após configurar o Firebase:

```powershell
Copy-Item .env.example .env
```

Edite `.env` e `frontend/firebase-config.js` e então inicie a aplicação:

```bash
docker compose up --build
```

Endereços locais:

- Frontend: <http://localhost:8080>
- Estacionamentos API: <http://localhost:3001>
- Vagas API: <http://localhost:3002>
- PostgreSQL: `localhost:5432`
- Swagger de estacionamentos: <http://localhost:3001/api-docs>
- Swagger de vagas: <http://localhost:3002/api-docs>

Os serviços criam suas tabelas e dados de demonstração na primeira inicialização. O PostgreSQL usa o volume `postgres-data`, portanto os dados permanecem após reiniciar os containers. Para encerrar, execute `docker compose down`; para também apagar os dados persistidos, remova o volume nomeado explicitamente com `docker compose down --volumes`.

## APIs

Todas as rotas abaixo exigem `Authorization: Bearer <Firebase ID token>`. A exceção são `/health` e `/api-docs`.

### Estacionamentos

| Método | Rota | Descrição |
|---|---|---|
| GET | `/estacionamentos` | Lista estacionamentos |
| GET | `/estacionamentos/{id}` | Consulta um estacionamento |
| POST | `/estacionamentos` | Cadastra um estacionamento |
| PUT | `/estacionamentos/{id}` | Atualiza um estacionamento |
| DELETE | `/estacionamentos/{id}` | Remove um estacionamento |
| GET | `/estacionamentos/{id}/disponibilidade` | Consulta vagas no serviço de vagas |

Exemplo de body para criar ou atualizar:

```json
{
  "nome": "VagaSync Zona Sul",
  "endereco": "Av. Wenceslau Escobar, 1000",
  "cidade": "Porto Alegre"
}
```

### Vagas

| Método | Rota | Descrição |
|---|---|---|
| GET | `/vagas` | Lista vagas |
| GET | `/vagas/{id}` | Consulta uma vaga |
| POST | `/vagas` | Cadastra uma vaga |
| PUT | `/vagas/{id}` | Atualiza uma vaga |
| DELETE | `/vagas/{id}` | Remove uma vaga |
| GET | `/vagas/estacionamento/{estacionamentoId}` | Lista vagas por estacionamento |
| PUT | `/vagas/{id}/status` | Atualiza o status simulado pelo sensor |
| GET | `/vagas/estacionamento/{estacionamentoId}/resumo` | Resumo de disponibilidade |
| GET | `/vagas/estacionamento/{estacionamentoId}/resumo-setores` | Resumo agrupado por setor |

Exemplo de body para criar ou atualizar:

```json
{
  "estacionamentoId": 1,
  "setor": "Térreo",
  "numero": "A03",
  "status": "LIVRE"
}
```

Os status aceitos são `LIVRE` e `OCUPADA`. A rota de disponibilidade encaminha o JWT do cliente ao serviço de vagas.

## Arquitetura e persistência

- `estacionamentos-service`: CRUD de estacionamentos e agregação da disponibilidade.
- `vagas-service`: CRUD, status e consultas de disponibilidade das vagas.
- PostgreSQL em container, com volume persistente.
- Firebase Authentication para login e Firebase Admin SDK para validação de JWT.
- Comunicação HTTP entre microsserviços usando `VAGAS_SERVICE_URL`.

O Compose usa uma senha padrão apenas para desenvolvimento local. Troque `POSTGRES_PASSWORD` por uma senha forte antes de qualquer ambiente compartilhado ou público.

Para publicar os serviços em uma plataforma como Render, configure em cada serviço `DATABASE_URL` apontando para um PostgreSQL acessível externamente, `FIREBASE_PROJECT_ID` e `FIREBASE_SERVICE_ACCOUNT` como segredo. No frontend, configure `VAGASYNC_API_URL` em `frontend/firebase-config.js` com a URL pública do serviço de estacionamentos e publique a pasta `frontend`. Cada serviço pode ser construído pelo Dockerfile em `services/<serviço>/Dockerfile`, usando a raiz do repositório como contexto de build.
