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
- **Empresário:** gerencia apenas os estacionamentos pelos quais é responsável: edita os dados, cadastra e ajusta vagas, aprova ou recusa pedidos e registra entradas e saídas. Não cria nem exclui estacionamentos.
- **Administrador geral:** cria e exclui estacionamentos, desenha o mapa de vagas, define o empresário responsável por cada estacionamento e altera o perfil dos usuários.

**Autenticação x autorização.** O Firebase faz a autenticação (login e emissão do JWT). O perfil de cliente ou empresário fica na tabela `usuarios` do PostgreSQL: todo usuário é registrado automaticamente no primeiro acesso como `CLIENTE`, e o administrador muda o perfil pela aba **Usuários** do painel. A mudança vale na próxima requisição, sem precisar sair e entrar de novo, e não exige a conta de serviço.

O administrador geral continua sendo uma claim do Firebase. Para conceder ou remover esse perfil (requer a conta de serviço no `.env`):

```bash
docker compose exec estacionamentos node services/shared/set-admin.js UID_DO_USUARIO grant
docker compose exec estacionamentos node services/shared/set-admin.js UID_DO_USUARIO revoke
```

Esse comando usa a conta de serviço do backend; nunca o exponha como rota pública. Depois de alterar o perfil de administrador, o usuário deve sair e entrar novamente. Usuários que tinham a claim antiga `entrepreneur` entram como `EMPRESARIO` no primeiro acesso.

### Cadastro de estacionamentos e veículos

O administrador cadastra o estacionamento informando, para cada andar, **quantas vagas cabem na vertical** (fileiras, até 26) e **na horizontal** (colunas, até 40). O sistema desenha uma grade com essas dimensões, e o administrador clica nos quadrados onde **não existe vaga** para apagá-los (é possível segurar e arrastar). Apenas os quadrados que ficam marcados viram vagas, então o número de vagas é o real, e não uma estimativa. Cada vaga recebe uma etiqueta pela posição: fileira (A, B, C…) mais coluna (1, 2, 3…), por exemplo **C2** = 3ª fileira, 2ª coluna. No mesmo formulário o administrador pode escolher o empresário responsável, ou fazer isso depois ao editar o estacionamento.

Depois da criação, ajustes pontuais são feitos com **Nova vaga**, **Editar** e **Excluir** em cada vaga.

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

Os testes sobem os dois serviços de verdade (Express + PostgreSQL) e fazem requisições HTTP contra eles com `supertest`, usando o runner nativo do Node (`node:test`). Eles cobrem autenticação (401), permissões por perfil (403), o gerenciamento de usuários e responsáveis, o cadastro pelo mapa de vagas, o CRUD de estacionamentos e vagas, o fluxo pedido → aprovação → saída, as regras da reserva, pedidos simultâneos e a comunicação entre os microsserviços.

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
| POST | `/estacionamentos` | Cadastra um estacionamento com o mapa de vagas de cada andar (admin) |
| PUT | `/estacionamentos/{id}` | Atualiza nome, endereço e cidade (empresário responsável ou admin) |
| DELETE | `/estacionamentos/{id}` | Remove estacionamento sem vagas ou histórico (admin) |
| PUT | `/estacionamentos/{id}/responsavel` | Define o empresário responsável, ou `null` para nenhum (admin) |
| GET | `/estacionamentos/{id}/andares` | Consulta a grade (fileiras × colunas) e o total de vagas de cada andar |
| GET | `/estacionamentos/{id}/disponibilidade` | Consulta vagas no serviço de vagas (usuário autenticado) |

Exemplo de body para criar (grade 2 × 3 com a posição A3 apagada = 5 vagas: A1, A2, B1, B2, B3):

```json
{
  "nome": "VagaSync Zona Sul",
  "endereco": "Av. Wenceslau Escobar, 1000",
  "cidade": "Porto Alegre",
  "responsavelUid": "UID_DE_UM_EMPRESARIO",
  "andares": [
    {
      "nome": "Térreo",
      "linhas": 2,
      "colunas": 3,
      "mapa": [
        [true, true, false],
        [true, true, true]
      ]
    }
  ]
}
```

`responsavelUid` é opcional. Em `mapa`, há uma lista por fileira, e cada posição é `true` (vaga) ou `false` (sem vaga).

### Usuários

| Método | Rota | Descrição |
|---|---|---|
| GET | `/usuarios/me` | Perfil do usuário autenticado (`CLIENTE` ou `EMPRESARIO`) e se é administrador |
| GET | `/usuarios` | Lista os usuários, com perfil e estacionamentos de cada um (admin) |
| PUT | `/usuarios/{uid}/perfil` | Altera o perfil para `CLIENTE` ou `EMPRESARIO` (admin). Um empresário que ainda é responsável por algum estacionamento não pode voltar a ser cliente (409) |

### Vagas

| Método | Rota | Descrição |
|---|---|---|
| GET | `/vagas` | Lista vagas (usuário autenticado) |
| GET | `/vagas/{id}` | Consulta uma vaga (usuário autenticado) |
| POST | `/vagas` | Cadastra uma vaga manualmente (empresário aprovado ou admin) |
| PUT | `/vagas/{id}` | Atualiza uma vaga do estacionamento próprio (empresário aprovado ou admin) |
| DELETE | `/vagas/{id}` | Remove vaga sem histórico de veículos (empresário aprovado ou admin) |
| POST | `/vagas/{id}/reservas` | Solicita vaga e informa a placa (cliente, pelo app) |
| POST | `/vagas/{id}/entrada` | Registra a entrada de um veículo no balcão: a vaga fica ocupada na hora (responsável pelo local ou admin) |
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
