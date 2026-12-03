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
4. Copie `.env.example` para `.env`, informe o ID do projeto em `FIREBASE_PROJECT_ID` e coloque o JSON completo da conta de serviço na variável `FIREBASE_SERVICE_ACCOUNT`.
5. Não publique nem versione `.env` ou a chave privada. O arquivo está excluído do Git e do contexto de build do Docker.

O frontend permite criar uma conta e entrar com e-mail/senha. O Firebase emite um ID token JWT; os dois serviços validam assinatura, expiração e projeto desse token antes de atender rotas de negócio. A documentação Swagger e `/health` permanecem públicas.

### Perfis de acesso

Há três perfis:

- **Cliente:** consulta estacionamentos e vagas e solicita uma vaga informando a placa. A solicitação fica pendente até o empresário aprovar ou recusar.
- **Empresário aprovado:** cadastra estacionamentos e gerencia apenas os próprios locais, inclusive pedidos, entradas e saídas.
- **Administrador geral:** pode gerenciar todos os estacionamentos e aprovar ou remover perfis de empresário.

Para aprovar um empresário, obtenha o UID do usuário em **Firebase Console > Authentication > Users** e execute na raiz do projeto:

```bash
docker compose exec estacionamentos node services/shared/set-entrepreneur.js UID_DO_USUARIO grant
docker compose exec estacionamentos node services/shared/set-entrepreneur.js UID_DO_USUARIO revoke
```

Para conceder ou remover o perfil de administrador geral:

```bash
docker compose exec estacionamentos node services/shared/set-admin.js UID_DO_USUARIO grant
docker compose exec estacionamentos node services/shared/set-admin.js UID_DO_USUARIO revoke
```

Esses comandos usam a conta de serviço do backend; nunca os exponha como rotas públicas. Depois de alterar um perfil, o usuário deve sair e entrar novamente para receber um ID token com a nova claim.

### Cadastro de estacionamentos e veículos

No cadastro do estacionamento, o empresário informa um ou mais andares e, para cada um, as dimensões do terreno, as dimensões estimadas de uma vaga e o percentual de área reservado à circulação. O sistema calcula uma **estimativa inicial** e gera etiquetas de vaga (por exemplo, A1, A2, B1). A estimativa não substitui a validação do layout físico; a disposição real deve ser conferida pelo responsável.

O cliente solicita uma vaga livre e informa a placa. Enquanto aguarda, a vaga fica como pendente e não pode ser solicitada por outra pessoa. Quando o empresário aprova a entrada, começa a contagem do tempo; ao registrar a saída, a API grava a duração total. Cada usuário pode ter apenas uma solicitação ou permanência ativa, e o banco protege essa regra contra solicitações simultâneas. Placas não são exibidas na listagem pública de vagas.

### Limite de requisições

- Até 60 requisições por minuto por IP nas rotas protegidas, antes da validação do token.
- Até 120 requisições por minuto por usuário autenticado.
- Até 30 alterações por minuto por usuário autenticado (`POST`, `PUT`, `PATCH` e `DELETE`).
- Ao exceder o limite, a API responde `429 Too Many Requests`, com `Retry-After` e mensagem JSON.

Os contadores são mantidos em memória em cada serviço e reiniciam quando o processo reinicia; para escalar para várias réplicas, use um armazenamento compartilhado de limites.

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

## Testes de integração

Os testes sobem os dois serviços de verdade (Express + PostgreSQL) e fazem requisições HTTP contra eles com `supertest`, usando o runner nativo do Node (`node:test`). Eles cobrem autenticação (401), permissões por perfil (403), o CRUD de estacionamentos e vagas, o fluxo pedido → aprovação → saída, as regras da reserva, pedidos simultâneos e a comunicação entre os microsserviços.

Requisitos: Node.js 22+ e o PostgreSQL do Compose em execução. Não é necessário configurar o Firebase.

```powershell
npm install
docker compose up -d db
npm test
```

- Os testes usam um banco separado, `vagasync_test`, criado automaticamente no mesmo container. Os dados do app (`vagasync`) não são alterados.
- O login do Firebase é simulado: um token no formato `teste:<uid>:<perfis>` (por exemplo, `teste:empresario-1:entrepreneur`) é aceito como usuário autenticado. A simulação existe apenas nos testes.
- Os limites de requisição ficam desligados nas rotas durante os testes e são verificados à parte.
- Se o `.env` definir outro `POSTGRES_PASSWORD`, exporte a mesma variável antes de rodar `npm test`.
- Testes marcados como `TODO` documentam bugs conhecidos: eles rodam e aparecem no relatório, mas não reprovam a suíte.

## APIs

Todas as rotas abaixo exigem `Authorization: Bearer <Firebase ID token>`. A exceção são `/health` e `/api-docs`.

### Estacionamentos

| Método | Rota | Descrição |
|---|---|---|
| GET | `/estacionamentos` | Lista estacionamentos (usuário autenticado) |
| GET | `/estacionamentos/{id}` | Consulta um estacionamento (usuário autenticado) |
| POST | `/estacionamentos` | Cadastra um estacionamento com um ou mais andares (empresário aprovado ou admin) |
| PUT | `/estacionamentos/{id}` | Atualiza os dados de um estacionamento próprio (empresário aprovado ou admin) |
| DELETE | `/estacionamentos/{id}` | Remove estacionamento sem vagas ou histórico (empresário aprovado ou admin) |
| GET | `/estacionamentos/{id}/andares` | Consulta dimensões e estimativa de capacidade |
| GET | `/estacionamentos/{id}/disponibilidade` | Consulta vagas no serviço de vagas (usuário autenticado) |

Exemplo de body para criar:

```json
{
  "nome": "VagaSync Zona Sul",
  "endereco": "Av. Wenceslau Escobar, 1000",
  "cidade": "Porto Alegre",
  "andares": [
    {
      "nome": "Térreo",
      "largura": 25,
      "comprimento": 30,
      "larguraVaga": 2.5,
      "comprimentoVaga": 5,
      "percentualCirculacao": 35
    }
  ]
}
```

### Vagas

| Método | Rota | Descrição |
|---|---|---|
| GET | `/vagas` | Lista vagas (usuário autenticado) |
| GET | `/vagas/{id}` | Consulta uma vaga (usuário autenticado) |
| POST | `/vagas` | Cadastra uma vaga manualmente (empresário aprovado ou admin) |
| PUT | `/vagas/{id}` | Atualiza uma vaga do estacionamento próprio (empresário aprovado ou admin) |
| DELETE | `/vagas/{id}` | Remove vaga sem histórico de veículos (empresário aprovado ou admin) |
| POST | `/vagas/{id}/reservas` | Solicita vaga e informa a placa |
| DELETE | `/reservas/{id}` | Cancela uma solicitação própria ainda pendente |
| GET | `/vagas/estacionamento/{estacionamentoId}/reservas` | Lista solicitações e histórico (responsável pelo local ou admin) |
| POST | `/reservas/{id}/aprovar` | Aprova entrada e inicia a contagem (responsável pelo local ou admin) |
| POST | `/reservas/{id}/rejeitar` | Recusa uma solicitação pendente (responsável pelo local ou admin) |
| POST | `/reservas/{id}/saida` | Registra saída e duração da permanência (responsável pelo local ou admin) |
| GET | `/vagas/estacionamento/{estacionamentoId}` | Lista vagas por estacionamento e indica `reservadaPorMim` |
| PUT | `/vagas/{id}/status` | Atualiza manualmente o status (empresário aprovado ou admin; sem sessão ativa) |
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

Os status das vagas são `LIVRE`, `PENDENTE` e `OCUPADA`. As reservas usam `PENDENTE`, `APROVADA`, `REJEITADA`, `CANCELADA` e `FINALIZADA`. A contagem começa em `approved_at` e termina em `finished_at`; a duração em segundos fica no histórico. A identidade e a autorização vêm do token Firebase validado, nunca de um UID enviado no body. A rota de disponibilidade encaminha o JWT do cliente ao serviço de vagas.

## Arquitetura e persistência

- `estacionamentos-service`: CRUD, cadastro de andares, estimativa de capacidade e agregação da disponibilidade.
- `vagas-service`: CRUD de vagas, solicitações por placa, aprovação de entrada, registro de saída e histórico de permanência.
- PostgreSQL em container, com volume persistente.
- Firebase Authentication para login e Firebase Admin SDK para validação de JWT.
- Comunicação HTTP entre microsserviços usando `VAGAS_SERVICE_URL`.

O Compose usa uma senha padrão apenas para desenvolvimento local. Troque `POSTGRES_PASSWORD` por uma senha forte antes de qualquer ambiente compartilhado ou público.

Para publicar os serviços em uma plataforma como Render, configure em cada serviço `DATABASE_URL` apontando para um PostgreSQL acessível externamente, `FIREBASE_PROJECT_ID` e `FIREBASE_SERVICE_ACCOUNT` como segredo. No frontend, configure `VAGASYNC_API_URL` e `VAGASYNC_VAGAS_API_URL` em `frontend/firebase-config.js` com as URLs públicas dos respectivos serviços e publique a pasta `frontend`. Cada serviço pode ser construído pelo Dockerfile em `services/<serviço>/Dockerfile`, usando a raiz do repositório como contexto de build.
