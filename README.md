# VagaSync

Plataforma para gerenciamento de estacionamentos e consulta da disponibilidade de vagas, organizada em microsserviços.

## Requisitos

- Node.js 22 ou superior (para desenvolvimento fora do Docker)
- Docker Desktop com Docker Compose
- Projeto no Firebase com o provedor de login por e-mail/senha habilitado

## Configuração do Firebase

O Compose usa por padrão o mesmo projeto Firebase público de `frontend/firebase-config.js` (`vagasync-7ecaa`). Para usar outro projeto, habilite o login por e-mail e senha no Firebase Console, atualize a configuração do app Web em `frontend/firebase-config.js` e defina `FIREBASE_PROJECT_ID` com o mesmo ID.

Configure `FIREBASE_SERVICE_ACCOUNT` apenas se precisar gerenciar claims de administrador ou verificar a revogação de tokens. Forneça o JSON da conta de serviço pelo ambiente ou em um `.env` local e mantenha a chave privada fora do Git e do contexto de build.

O frontend permite criar uma conta e entrar com e-mail/senha. O Firebase emite um ID token JWT; os dois serviços validam assinatura, expiração e projeto desse token antes de atender rotas de negócio. A documentação Swagger e `/health` permanecem públicas.

### Perfis de acesso

O VagaSync é um sistema de gestão do pátio: o motorista não precisa de conta. Há três perfis:

- **Administrador da plataforma:** responsável pelo VagaSync como produto. Cadastra e exclui estacionamentos, desenha o mapa de vagas, define o proprietário de cada estacionamento, gerencia os perfis e tem acesso global aos dados.
- **Proprietário (empresário):** responsável pelos próprios estacionamentos. Vê a ocupação e os indicadores (ocupação atual, entradas e saídas do dia, permanência média), consulta o histórico de movimentações, configura os dados do estabelecimento, **redesenha o mapa de vagas** e **cria e remove os seus operadores**. Também pode operar.
- **Operador:** responsável pela operação diária de um estacionamento. Clica numa vaga livre do mapa para marcá-la como ocupada, clica numa vaga ocupada para liberá-la e consulta a ocupação. Não há cadastro de placa: é um controle simples de ocupação. Vê apenas os estacionamentos em que foi cadastrado.

Uma conta criada pela tela de login começa **sem perfil** e não vê nenhum estacionamento até receber um papel.

**Autenticação x autorização.** O Firebase faz a autenticação (login e emissão do JWT). O perfil (`SEM_PERFIL`, `EMPRESARIO` ou `OPERADOR`) fica na tabela `usuarios` do PostgreSQL, e o vínculo do operador com o estacionamento fica em `operadores_estacionamento`. Toda rota descobre o papel do usuário naquele estacionamento (`ADMIN`, `PROPRIETARIO` ou `OPERADOR`, em `services/shared/acesso.js`) e responde 403 quando ele não tem acesso. As mudanças valem na próxima requisição e não exigem a conta de serviço.

**Como o proprietário cria um operador.** No card do estacionamento, o proprietário informa o nome, o e-mail e uma senha inicial. O navegador cria a conta no Firebase com uma segunda instância do SDK, sem deslogar o proprietário, e envia o ID token da conta nova para `POST /estacionamentos/{id}/operadores`. A API valida esse token antes de vincular a conta, então só é possível vincular uma conta cujo acesso o proprietário conhece.

O administrador geral continua sendo uma claim do Firebase. Para conceder ou remover esse perfil (requer a conta de serviço no `.env`):

```bash
docker compose exec estacionamentos node services/shared/set-admin.js UID_DO_USUARIO grant
docker compose exec estacionamentos node services/shared/set-admin.js UID_DO_USUARIO revoke
```

Esse comando usa a conta de serviço do backend; nunca o exponha como rota pública. Depois de alterar o perfil de administrador, o usuário deve sair e entrar novamente. Usuários que tinham a claim antiga `entrepreneur` entram como `EMPRESARIO` no primeiro acesso.

### Cadastro de estacionamentos e controle de ocupação

O administrador cadastra o estacionamento informando, para cada andar, **quantas vagas cabem na vertical** (fileiras, até 26) e **na horizontal** (colunas, até 40). O sistema desenha uma grade com essas dimensões, e o administrador clica nos quadrados onde **não existe vaga** para apagá-los (é possível segurar e arrastar). Apenas os quadrados que ficam marcados viram vagas, então o número de vagas é o real, e não uma estimativa. Cada vaga recebe uma etiqueta pela posição: fileira (A, B, C…) mais coluna (1, 2, 3…), por exemplo **C2** = 3ª fileira, 2ª coluna. No mesmo formulário o administrador pode escolher o empresário responsável, ou fazer isso depois ao editar o estacionamento.

Na operação, o mapa mostra cada vaga como livre ou ocupada. O operador clica numa vaga livre e marca como ocupada: a contagem começa. Ao clicar numa vaga ocupada, vê há quanto tempo ela está ocupada e quem registrou, e libera a vaga: a permanência fica gravada no histórico.

O proprietário (ou o admin) também redesenha o mapa em **Editar estacionamento**: muda o tamanho da grade, apaga ou acrescenta vagas e andares. Vagas ocupadas precisam ser liberadas antes de serem apagadas, e o histórico das vagas apagadas é mantido. O banco garante que dois operadores não ocupem a mesma vaga ao mesmo tempo.

### Limite de requisições

- Até 60 requisições por minuto por IP nas rotas protegidas, antes da validação do token.
- Até 120 requisições por minuto por usuário autenticado.
- Até 30 alterações por minuto por usuário autenticado (`POST`, `PUT`, `PATCH` e `DELETE`).
- Ao exceder o limite, a API responde `429 Too Many Requests`, com `Retry-After` e mensagem JSON.

Os contadores são mantidos em memória em cada serviço e reiniciam quando o processo reinicia; para escalar para várias réplicas, use um armazenamento compartilhado de limites.

## Executar localmente

Na raiz do projeto, inicie a aplicação sem criar um `.env`:

```bash
docker compose up -d --build
```

O Compose já define os valores locais. Para sobrescrevê-los, use variáveis do ambiente ou um `.env` opcional baseado em `.env.example`.

Endereços locais:

- Frontend: <http://localhost:8080>
- Estacionamentos API: <http://localhost:3001>
- Vagas API: <http://localhost:3002>
- PostgreSQL: `localhost:5432`
- Swagger de estacionamentos: <http://localhost:3001/api-docs>
- Swagger de vagas: <http://localhost:3002/api-docs>

Os serviços criam suas tabelas na primeira inicialização, e o banco começa **vazio**: o administrador cria o primeiro estacionamento pelo mapa. Para criar dois estacionamentos de exemplo (VagaSync Centro e VagaSync Moinhos) num banco novo, defina `DADOS_EXEMPLO=true` no `.env`; eles são criados uma única vez. O PostgreSQL usa o volume `postgres-data`, portanto os dados permanecem após reiniciar os containers. Para encerrar, execute `docker compose down`; para também apagar os dados persistidos, remova o volume nomeado explicitamente com `docker compose down --volumes`.

## Testes de integração

Os testes sobem os dois serviços de verdade (Express + PostgreSQL) e fazem requisições HTTP contra eles com `supertest`, usando o runner nativo do Node (`node:test`). Eles cobrem autenticação (401), permissões por perfil (403), o gerenciamento de usuários e responsáveis, o cadastro pelo mapa de vagas, a edição do mapa pelo proprietário, o CRUD de estacionamentos e vagas, o fluxo ocupar → liberar com o histórico de permanência, operadores e indicadores, acessos simultâneos à mesma vaga e a comunicação entre os microsserviços.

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
- Todos os testes são executados: não há testes pulados nem marcados como `TODO`.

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
| GET | `/estacionamentos/{id}/andares` | Consulta a grade (fileiras × colunas), o mapa atual e o total de vagas de cada andar |
| PUT | `/estacionamentos/{id}/andares` | Redesenha os andares e o mapa (proprietário ou admin); vaga ocupada não pode ser apagada (409) |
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
| GET | `/usuarios/me` | Perfil do usuário autenticado (`SEM_PERFIL`, `EMPRESARIO` ou `OPERADOR`) e se é administrador |
| GET | `/usuarios` | Lista os usuários, com perfil, estacionamentos próprios e onde operam (admin) |
| PUT | `/usuarios/{uid}/perfil` | Torna proprietário (`EMPRESARIO`) ou remove o acesso (`SEM_PERFIL`) (admin). Um proprietário que ainda tem estacionamento não perde o perfil (409) |
| GET | `/estacionamentos/{id}/operadores` | Lista os operadores do estacionamento (proprietário ou admin) |
| POST | `/estacionamentos/{id}/operadores` | Vincula um operador pelo ID token da conta criada (proprietário ou admin) |
| DELETE | `/estacionamentos/{id}/operadores/{uid}` | Remove o operador; sem outro vínculo, a conta volta a `SEM_PERFIL` (proprietário ou admin) |
| GET | `/estacionamentos/{id}/indicadores` | Ocupação, entradas e saídas do dia e permanência média (proprietário ou admin) |

### Vagas

| Método | Rota | Descrição |
|---|---|---|
| GET | `/vagas` | Lista todas as vagas (admin) |
| GET | `/vagas/{id}` | Consulta uma vaga (quem opera o estacionamento) |
| GET | `/vagas/estacionamento/{estacionamentoId}` | Mapa: vagas com posição, status e, se ocupada, desde quando e quem registrou (quem opera) |
| POST | `/vagas/{id}/entrada` | Marca a vaga como ocupada e inicia a contagem (operador, proprietário ou admin) |
| POST | `/reservas/{id}/saida` | Libera a vaga e grava a permanência (operador, proprietário ou admin) |
| GET | `/vagas/estacionamento/{estacionamentoId}/reservas` | Histórico de movimentações (proprietário ou admin) |
| GET | `/vagas/estacionamento/{estacionamentoId}/resumo` | Resumo de disponibilidade (quem opera) |
| GET | `/vagas/estacionamento/{estacionamentoId}/resumo-setores` | Resumo agrupado por setor (quem opera) |
| POST | `/vagas` | Cadastra uma vaga manualmente (proprietário ou admin) |
| PUT | `/vagas/{id}` | Atualiza uma vaga livre (proprietário ou admin) |
| PUT | `/vagas/{id}/status` | Libera ou ocupa manualmente uma vaga sem ocupação registrada (proprietário ou admin) |
| DELETE | `/vagas/{id}` | Remove vaga sem histórico de ocupação (proprietário ou admin) |

Exemplo de body para criar ou atualizar:

```json
{
  "estacionamentoId": 1,
  "setor": "Térreo",
  "numero": "A03",
  "status": "LIVRE"
}
```

As vagas ficam `LIVRE` ou `OCUPADA`. Cada movimentação é um registro em `reservas_veiculos` (a tabela e as rotas `/reservas` mantêm o nome do modelo anterior, para não quebrar bancos existentes): fica `APROVADA` enquanto a vaga está ocupada e `FINALIZADA` depois que ela é liberada. A contagem começa em `approved_at` e termina em `finished_at`, e a duração em segundos fica no histórico. A identidade e a autorização vêm do token Firebase validado, nunca de um UID enviado no body. A rota de disponibilidade encaminha o JWT do usuário ao serviço de vagas.

## Arquitetura e persistência

- `estacionamentos-service`: CRUD, cadastro de andares, estimativa de capacidade e agregação da disponibilidade.
- `vagas-service`: mapa de vagas, ocupação e liberação, histórico de permanência e ajustes manuais de vagas.
- PostgreSQL em container, com volume persistente.
- Firebase Authentication para login e Firebase Admin SDK para validação de JWT.
- Comunicação HTTP entre microsserviços usando `VAGAS_SERVICE_URL`.

O Compose usa uma senha padrão apenas para desenvolvimento local. Troque `POSTGRES_PASSWORD` por uma senha forte antes de qualquer ambiente compartilhado ou público.

Para publicar os serviços em uma plataforma como Render, configure em cada serviço `DATABASE_URL` apontando para um PostgreSQL acessível externamente, `FIREBASE_PROJECT_ID` e `FIREBASE_SERVICE_ACCOUNT` como segredo. No frontend, configure `VAGASYNC_API_URL` e `VAGASYNC_VAGAS_API_URL` em `frontend/firebase-config.js` com as URLs públicas dos respectivos serviços e publique a pasta `frontend`. Cada serviço pode ser construído pelo Dockerfile em `services/<serviço>/Dockerfile`, usando a raiz do repositório como contexto de build.


## Organização do backend

Cada serviço segue o fluxo `routes → controllers → services → repositories → PostgreSQL`.

```text
services/
├── estacionamentos-service/
│   ├── index.js                  # Inicialização e porta HTTP
│   ├── app.js                    # Express, autenticação, rotas e erros
│   ├── routes/                   # URLs e permissões de cada operação
│   ├── controllers/              # Adaptação entre HTTP e operações
│   ├── services/                 # Regras de estacionamentos, andares e usuários
│   ├── repositories/             # Consultas SQL parametrizadas
│   ├── middlewares/              # Verificação de acesso ao estacionamento
│   ├── clients/vagas.client.js   # Chamada HTTP ao serviço de vagas
│   ├── database/
│   │   ├── pool.js               # Conexões pg via DATABASE_URL
│   │   ├── schema.js             # Execução de migrações e dados de exemplo
│   │   └── migrations/           # Alterações versionadas do banco
│   └── docs/                     # Swagger e descrição dos endpoints
├── vagas-service/                # Mesmas camadas para vagas e movimentações
└── shared/                       # Autenticação, perfis, limites e utilitários
```

### Onde o banco é chamado

`database/pool.js` cria uma instância de `Pool` da biblioteca `pg`, usando
`process.env.DATABASE_URL`. Os repositories enviam SQL ao PostgreSQL com
`conexao.query(sql, parametros)`. Os services aplicam as regras e coordenam
transações: a mesma conexão `cliente` é passada a todos os repositories entre
`BEGIN` e `COMMIT` ou `ROLLBACK`, e liberada no `finally`.

Os controllers usam `shared/controller.js` para extrair os dados da requisição
e converter o resultado `{ status, data }` em resposta HTTP. Os services não
recebem objetos Express; o status permanece no resultado da operação para
preservar o contrato existente das APIs.

O frontend chama as APIs por `fetch` em `frontend/script.js`. A consulta de
disponibilidade entre serviços fica em `clients/vagas.client.js`, que encaminha
o token do usuário. Ambos os serviços continuam compartilhando o banco: esta
reorganização separa responsabilidades no código, sem isolar os dados.

### Migrações

Cada serviço registra suas migrações em `schema_migrations` com serviço, versão
e data de aplicação. A migração `001-initial` preserva os comandos idempotentes
anteriores para funcionar também em bancos já existentes. Alterações e registro
da versão são confirmados na mesma transação; um lock no PostgreSQL impede
aplicações concorrentes sobre as tabelas compartilhadas.

Para evoluir o banco, crie uma nova migração e acrescente-a à lista em
`database/schema.js`; não edite uma migração já aplicada. Os dados opcionais de
exemplo continuam separados, controlados por `DADOS_EXEMPLO` e `dados_iniciais`.
O serviço de vagas deve inicializar antes do de estacionamentos, como definido
no Compose. Não é necessário apagar o volume para adotar a estrutura nova.

### Roteiro para apresentação

1. Abra `docker-compose.yml`: mostre o PostgreSQL, `DATABASE_URL` e o volume.
2. Abra `database/pool.js`: explique que `pg` conecta o Node ao PostgreSQL.
3. Abra a rota `POST /estacionamentos` e seu controller.
4. Abra `services/estacionamentos.service.js`, função `criar`: mostre validação
   e transação para cadastrar estacionamento, andares e vagas juntos.
5. Abra `repositories/estacionamentos.repository.js`: mostre o `INSERT` e seus
   parâmetros, sem expor credenciais.
6. Mostre `database/migrations/001-initial.js`: ali está a definição das tabelas.
7. Cadastre pela interface e consulte o registro no banco para demonstrar a
   persistência. O Firebase autentica; o PostgreSQL armazena os dados de negócio.
