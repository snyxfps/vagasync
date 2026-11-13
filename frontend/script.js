const API_ESTACIONAMENTOS =
  window.VAGASYNC_API_URL || 'http://localhost:3001';
const API_VAGAS =
  window.VAGASYNC_VAGAS_API_URL || 'http://localhost:3002';
const firebaseConfig = window.VAGASYNC_FIREBASE_CONFIG;
const authPanel = document.getElementById('auth-panel');
const authForm = document.getElementById('auth-form');
const authStatus = document.getElementById('auth-status');
const appContent = document.getElementById('app-content');
const lista = document.getElementById('lista-estacionamentos');
const filtroBusca = document.getElementById('filtro-busca');
const filtroCidade = document.getElementById('filtro-cidade');
const filtroDisponibilidade = document.getElementById('filtro-disponibilidade');
const contadorEstacionamentos = document.getElementById('contador-estacionamentos');
const registrosEstacionamentos = [];
const ferramentasAdmin = document.getElementById('admin-tools');
const adminDialog = document.getElementById('admin-dialog');
const adminForm = document.getElementById('admin-form');
const adminCampos = document.getElementById('admin-form-fields');
const adminDialogStatus = document.getElementById('admin-dialog-status');
const reservaDialog = document.getElementById('reserva-dialog');
const reservaForm = document.getElementById('reserva-form');
const reservaDialogStatus = document.getElementById('reserva-dialog-status');
let usuarioAdmin = false;
let usuarioGestor = false;
let salvarFormularioAdmin;
let areaAtualDaSolicitacao;

function mostrarErroFirebase(erro) {
  const mensagens = {
    'auth/email-already-in-use': 'Este e-mail já possui uma conta.',
    'auth/invalid-credential': 'E-mail ou senha inválidos.',
    'auth/invalid-email': 'Informe um endereço de e-mail válido.',
    'auth/weak-password': 'A senha deve ter pelo menos 6 caracteres.'
  };
  return mensagens[erro.code] || 'Não foi possível autenticar. Tente novamente.';
}

function criarElemento(tag, texto, classe) {
  const elemento = document.createElement(tag);
  elemento.textContent = texto;
  if (classe) elemento.classList.add(classe);
  return elemento;
}

async function requisitarApi(
  caminho,
  baseUrl = API_ESTACIONAMENTOS,
  opcoes = {}
) {
  const usuario = firebase.auth().currentUser;
  if (!usuario) throw new Error('Faça login para consultar a API.');

  const token = await usuario.getIdToken();
  const resposta = await fetch(`${baseUrl}${caminho}`, {
    ...opcoes,
    headers: {
      ...opcoes.headers,
      Authorization: `Bearer ${token}`
    }
  });
  if (!resposta.ok) {
    const corpo = await resposta.json().catch(() => ({}));
    throw new Error(corpo.mensagem || `A API respondeu com HTTP ${resposta.status}`);
  }
  if (resposta.status === 204) return null;
  return resposta.json();
}

async function carregarDisponibilidade(estacionamentoId, area) {
  try {
    const registro = registrosEstacionamentos.find(
      item => item.estacionamento.id === estacionamentoId
    );
    const consultas = [
      requisitarApi(`/estacionamentos/${estacionamentoId}/disponibilidade`),
      requisitarApi(
        `/vagas/estacionamento/${estacionamentoId}`,
        API_VAGAS
      ),
      requisitarApi(`/estacionamentos/${estacionamentoId}/andares`)
    ];
    const podeGerenciar = usuarioGestor && registro?.estacionamento.administravel;
    if (podeGerenciar) {
      consultas.push(requisitarApi(
        `/vagas/estacionamento/${estacionamentoId}/reservas`,
        API_VAGAS
      ));
    }
    const [dados, vagas, andares, reservas] = await Promise.all(consultas);
    const setores = dados.disponibilidade.setores;
    if (registro) {
      registro.disponibilidadeCarregada = true;
      registro.total = setores.reduce((soma, setor) => soma + setor.total, 0);
      registro.livres = setores.reduce((soma, setor) => soma + setor.livres, 0);
      registro.vagas = vagas;
      registro.andares = andares;
    }

    const titulo = document.createElement('div');
    titulo.classList.add('disponibilidade-titulo');
    titulo.append(
      criarElemento('span', 'Disponibilidade'),
      criarElemento('span', `${registro?.livres ?? 0} vagas livres`)
    );
    area.replaceChildren();
    area.appendChild(titulo);
    if (andares.length > 0) {
      const listaAndares = document.createElement('div');
      listaAndares.classList.add('lista-andares');
      andares.forEach(andar => {
        listaAndares.appendChild(criarElemento(
          'span',
          `${andar.nome}: ${andar.largura} × ${andar.comprimento} m · ${andar.capacidade} vagas estimadas`
        ));
      });
      area.appendChild(listaAndares);
    }
    setores.forEach(setor => {
      const bloco = document.createElement('div');
      bloco.classList.add('setor');
      bloco.appendChild(criarElemento('h4', setor.setor));
      const resumo = document.createElement('div');
      resumo.classList.add('resumo-vagas');
      resumo.append(
        criarElemento('span', `Total: ${setor.total}`),
        criarElemento('span', `Livres: ${setor.livres}`, 'status-livre'),
        criarElemento('span', `Ocupadas: ${setor.ocupadas}`, 'status-ocupada')
      );
      bloco.appendChild(resumo);
      area.appendChild(bloco);
    });
    if (setores.length === 0) {
      area.appendChild(criarElemento('p', 'Nenhuma vaga cadastrada.', 'aviso-disponibilidade'));
    }
    renderizarVagas(estacionamentoId, vagas, area, Boolean(podeGerenciar));
    if (podeGerenciar) renderizarControleEmpresario(estacionamentoId, reservas, area);
    aplicarFiltros();
  } catch (erro) {
    const registro = registrosEstacionamentos.find(
      item => item.estacionamento.id === estacionamentoId
    );
    if (registro) registro.disponibilidadeCarregada = false;
    area.replaceChildren(
      criarElemento('p', 'Disponibilidade indisponível no momento.', 'aviso-disponibilidade')
    );
    aplicarFiltros();
    console.error(erro);
  }
}

function renderizarVagas(estacionamentoId, vagas, area, podeGerenciar) {
  const listaVagas = document.createElement('div');
  listaVagas.classList.add('lista-vagas');
  listaVagas.appendChild(criarElemento('h4', 'Vagas'));

  if (vagas.length === 0) {
    listaVagas.appendChild(
      criarElemento('p', 'Nenhuma vaga cadastrada.', 'aviso-disponibilidade')
    );
    area.appendChild(listaVagas);
    return;
  }

  vagas.forEach(vaga => {
    const item = document.createElement('div');
    item.classList.add('vaga-item');
    const identificacao = document.createElement('div');
    identificacao.classList.add('vaga-identificacao');
    identificacao.append(
      criarElemento('strong', vaga.numero),
      criarElemento('span', vaga.setor)
    );

    const estado = vaga.status === 'PENDENTE'
      ? vaga.reservadaPorMim ? 'Aguardando aprovação' : 'Solicitação pendente'
      : vaga.status === 'OCUPADA'
        ? vaga.reservadaPorMim ? 'Entrada aprovada' : 'Ocupada'
        : 'Livre';
    const status = criarElemento(
      'span',
      estado,
      vaga.status === 'LIVRE' || vaga.reservadaPorMim
        ? 'vaga-status-livre'
        : 'vaga-status-ocupada'
    );
    item.append(identificacao, status);

    if (vaga.status === 'LIVRE' || (vaga.status === 'PENDENTE' && vaga.reservadaPorMim)) {
      const botao = document.createElement('button');
      botao.type = 'button';
      botao.classList.add('botao-vaga');
      botao.classList.toggle('botao-liberar', vaga.reservadaPorMim);
      botao.textContent = vaga.reservadaPorMim ? 'Cancelar pedido' : 'Solicitar';
      botao.addEventListener('click', async () => {
        botao.disabled = true;
        try {
          if (vaga.reservadaPorMim) {
            await requisitarApi(`/reservas/${vaga.reservaId}`, API_VAGAS, {
              method: 'DELETE'
            });
            await carregarDisponibilidade(estacionamentoId, area);
          } else {
            abrirSolicitacao(estacionamentoId, vaga.id, area);
          }
        } catch (erro) {
          const aviso = area.querySelector('.aviso-acao');
          if (aviso) aviso.textContent = erro.message;
          console.error(erro);
        } finally {
          botao.disabled = false;
        }
      });
      item.appendChild(botao);
    }

    if (podeGerenciar) {
      const acoes = document.createElement('div');
      acoes.classList.add('acoes-vaga-admin');
      acoes.append(
        criarBotaoAdmin('Editar', 'botao-editar', () => {
          salvarVaga(estacionamentoId, vaga);
        }),
        criarBotaoAdmin('Excluir', 'botao-excluir', async () => {
          if (!window.confirm(`Excluir a vaga "${vaga.numero}"?`)) return;
          try {
            await requisitarApi(`/vagas/${vaga.id}`, API_VAGAS, {
              method: 'DELETE'
            });
            await carregarEstacionamentos();
            document.getElementById('app-status').textContent = 'Vaga excluída.';
          } catch (erro) {
            const aviso = area.querySelector('.aviso-acao');
            if (aviso) aviso.textContent = erro.message;
            console.error(erro);
          }
        })
      );
      item.appendChild(acoes);
    }

    listaVagas.appendChild(item);
  });

  const avisoAcao = criarElemento('p', '', 'aviso-acao');
  avisoAcao.setAttribute('role', 'status');
  area.append(listaVagas, avisoAcao);
}

function abrirSolicitacao(estacionamentoId, vagaId, area) {
  reservaForm.dataset.estacionamentoId = estacionamentoId;
  reservaForm.dataset.vagaId = vagaId;
  areaAtualDaSolicitacao = area;
  reservaDialogStatus.textContent = '';
  reservaForm.elements.placa.value = '';
  reservaDialog.showModal();
  reservaForm.elements.placa.focus();
}

reservaForm.addEventListener('submit', async evento => {
  evento.preventDefault();
  const botao = document.getElementById('enviar-reserva');
  botao.disabled = true;
  reservaDialogStatus.textContent = 'Enviando solicitação...';
  const estacionamentoId = Number(reservaForm.dataset.estacionamentoId);
  const vagaId = Number(reservaForm.dataset.vagaId);
  try {
    await requisitarApi(`/vagas/${vagaId}/reservas`, API_VAGAS, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ placa: reservaForm.elements.placa.value })
    });
    reservaDialog.close();
    document.getElementById('app-status').textContent =
      'Solicitação enviada. Aguarde a aprovação do estacionamento.';
    await carregarDisponibilidade(estacionamentoId, areaAtualDaSolicitacao);
  } catch (erro) {
    reservaDialogStatus.textContent = erro.message;
    console.error(erro);
  } finally {
    botao.disabled = false;
  }
});

function fecharDialogoReserva() {
  reservaDialog.close();
}

document.getElementById('cancelar-reserva')
  .addEventListener('click', fecharDialogoReserva);
document.getElementById('fechar-reserva')
  .addEventListener('click', fecharDialogoReserva);

function renderizarControleEmpresario(estacionamentoId, reservas, area) {
  const painel = document.createElement('section');
  painel.classList.add('controle-empresario');
  painel.append(
    criarElemento('h4', 'Controle de veículos'),
    criarElemento('p', 'Aprove a entrada para iniciar a contagem; registre a saída para salvar a permanência.')
  );
  const listaReservas = document.createElement('div');
  listaReservas.classList.add('lista-reservas');
  if (!reservas.length) {
    listaReservas.appendChild(criarElemento('p', 'Nenhuma solicitação ou permanência registrada.'));
  }

  reservas.forEach(reserva => {
    const linha = document.createElement('article');
    linha.classList.add('reserva-item');
    const detalhes = document.createElement('div');
    detalhes.append(
      criarElemento('strong', `${reserva.placa} · ${reserva.numero}`),
      criarElemento('span', `${reserva.setor} · ${rotuloStatusReserva(reserva.status)}`)
    );
    if (reserva.status === 'APROVADA') {
      const inicio = new Date(reserva.entradaEm);
      const minutos = Math.max(0, Math.floor((Date.now() - inicio.getTime()) / 60000));
      detalhes.appendChild(criarElemento('span', `No local há ${minutos} min`));
    } else if (reserva.status === 'FINALIZADA') {
      detalhes.appendChild(criarElemento(
        'span',
        `Permanência: ${formatarDuracao(reserva.duracaoSegundos)}`
      ));
    }
    linha.appendChild(detalhes);

    const botoes = document.createElement('div');
    botoes.classList.add('acoes-reserva');
    if (reserva.status === 'PENDENTE') {
      botoes.append(
        criarBotaoAdmin('Aprovar entrada', 'botao-criar', () =>
          decidirReserva(reserva.id, 'aprovar', estacionamentoId, area)),
        criarBotaoAdmin('Recusar', 'botao-excluir', () =>
          decidirReserva(reserva.id, 'rejeitar', estacionamentoId, area))
      );
    } else if (reserva.status === 'APROVADA') {
      botoes.appendChild(criarBotaoAdmin('Registrar saída', 'botao-criar', async () => {
        if (!window.confirm(`Confirmar a saída do veículo ${reserva.placa}?`)) return;
        try {
          const resultado = await requisitarApi(`/reservas/${reserva.id}/saida`, API_VAGAS, {
            method: 'POST'
          });
          document.getElementById('app-status').textContent =
            `Saída registrada. Permanência: ${formatarDuracao(resultado.duracaoSegundos)}.`;
          await carregarDisponibilidade(estacionamentoId, area);
        } catch (erro) {
          document.getElementById('app-status').textContent = erro.message;
        }
      }));
    }
    if (botoes.childElementCount) linha.appendChild(botoes);
    listaReservas.appendChild(linha);
  });
  painel.appendChild(listaReservas);
  area.appendChild(painel);
}

function rotuloStatusReserva(status) {
  return {
    PENDENTE: 'aguardando aprovação',
    APROVADA: 'entrada aprovada',
    REJEITADA: 'recusada',
    CANCELADA: 'cancelada',
    FINALIZADA: 'finalizada'
  }[status] || status;
}

function formatarDuracao(segundos) {
  const totalMinutos = Math.max(0, Math.floor(Number(segundos || 0) / 60));
  const horas = Math.floor(totalMinutos / 60);
  const minutos = totalMinutos % 60;
  return horas ? `${horas} h ${minutos} min` : `${minutos} min`;
}

async function decidirReserva(id, decisao, estacionamentoId, area) {
  try {
    await requisitarApi(`/reservas/${id}/${decisao}`, API_VAGAS, { method: 'POST' });
    document.getElementById('app-status').textContent =
      decisao === 'aprovar' ? 'Entrada aprovada.' : 'Solicitação recusada.';
    await carregarDisponibilidade(estacionamentoId, area);
  } catch (erro) {
    document.getElementById('app-status').textContent = erro.message;
  }
}
function normalizarTexto(texto) {
  return texto
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR')
    .trim();
}

function aplicarFiltros() {
  const termo = normalizarTexto(filtroBusca.value);
  const cidade = filtroCidade.value;
  const disponibilidade = filtroDisponibilidade.value;
  let quantidadeVisivel = 0;

  registrosEstacionamentos.forEach(registro => {
    const { estacionamento } = registro;
    const textoEstacionamento = normalizarTexto(
      `${estacionamento.nome} ${estacionamento.endereco} ${estacionamento.cidade}`
    );
    const correspondeBusca = !termo || textoEstacionamento.includes(termo);
    const correspondeCidade = !cidade || estacionamento.cidade === cidade;
    const correspondeDisponibilidade = !disponibilidade ||
      (registro.disponibilidadeCarregada &&
        (disponibilidade === 'livres'
          ? registro.livres > 0
          : registro.total > 0 && registro.livres === 0));
    const visivel = correspondeBusca && correspondeCidade && correspondeDisponibilidade;

    registro.cartao.hidden = !visivel;
    if (visivel) quantidadeVisivel += 1;
  });

  contadorEstacionamentos.textContent =
    `Mostrando ${quantidadeVisivel} de ${registrosEstacionamentos.length} estacionamentos`;

  const estadoVazio = lista.querySelector('.mensagem-vazia');
  if (registrosEstacionamentos.length > 0 && quantidadeVisivel === 0 && !estadoVazio) {
    const mensagem = document.createElement('div');
    mensagem.classList.add('mensagem-vazia');
    mensagem.append(
      criarElemento('strong', 'Nenhum estacionamento encontrado'),
      criarElemento('span', 'Tente ajustar os filtros ou limpar a busca.')
    );
    lista.appendChild(mensagem);
  } else if (quantidadeVisivel > 0 && estadoVazio) {
    estadoVazio.remove();
  }
}

function preencherFiltroCidades(estacionamentos) {
  filtroCidade.replaceChildren(
    criarElemento('option', 'Todas as cidades')
  );
  filtroCidade.options[0].value = '';

  const cidades = [...new Set(estacionamentos.map(item => item.cidade))]
    .sort((a, b) => a.localeCompare(b, 'pt-BR'));
  cidades.forEach(cidade => {
    const opcao = criarElemento('option', cidade);
    opcao.value = cidade;
    filtroCidade.appendChild(opcao);
  });
}

function criarBotaoAdmin(texto, classe, acao) {
  const botao = document.createElement('button');
  botao.type = 'button';
  botao.classList.add('botao-admin', classe);
  botao.textContent = texto;
  botao.addEventListener('click', acao);
  return botao;
}

function abrirFormularioAdmin(titulo, campos, acao, configurarCampos) {
  document.getElementById('admin-dialog-title').textContent = titulo;
  adminDialogStatus.textContent = '';
  adminCampos.replaceChildren();
  salvarFormularioAdmin = acao;

  campos.forEach(campo => {
    const label = document.createElement('label');
    label.classList.add('campo-dialogo');
    label.appendChild(criarElemento('span', campo.rotulo));

    let entrada;
    if (campo.opcoes) {
      entrada = document.createElement('select');
      campo.opcoes.forEach(opcao => {
        const elemento = criarElemento('option', opcao.rotulo);
        elemento.value = opcao.valor;
        entrada.appendChild(elemento);
      });
    } else {
      entrada = document.createElement('input');
      entrada.type = campo.tipo || 'text';
      if (campo.tipo === 'number') entrada.min = '1';
    }

    entrada.name = campo.nome;
    entrada.required = true;
    entrada.value = campo.valor ?? '';
    label.appendChild(entrada);
    adminCampos.appendChild(label);
  });
  if (configurarCampos) configurarCampos(adminCampos);

  adminDialog.showModal();
  adminCampos.querySelector('input, select')?.focus();
}

function adicionarGrupoAndar(container, valores = {}) {
  const grupo = document.createElement('fieldset');
  grupo.classList.add('grupo-andar');
  const titulo = document.createElement('legend');
  titulo.textContent = 'Andar';
  grupo.appendChild(titulo);

  const campos = [
    { nome: 'nome', rotulo: 'Nome do andar', tipo: 'text', valor: valores.nome || '' },
    { nome: 'largura', rotulo: 'Largura do terreno (m)', tipo: 'number', valor: valores.largura || 10 },
    { nome: 'comprimento', rotulo: 'Comprimento do terreno (m)', tipo: 'number', valor: valores.comprimento || 20 },
    { nome: 'larguraVaga', rotulo: 'Largura de cada vaga (m)', tipo: 'number', valor: valores.larguraVaga || 2.5 },
    { nome: 'comprimentoVaga', rotulo: 'Comprimento de cada vaga (m)', tipo: 'number', valor: valores.comprimentoVaga || 5 },
    { nome: 'percentualCirculacao', rotulo: 'Área estimada para circulação (%)', tipo: 'number', valor: valores.percentualCirculacao ?? 35 }
  ];
  campos.forEach(campo => {
    const label = document.createElement('label');
    label.classList.add('campo-dialogo');
    label.appendChild(criarElemento('span', campo.rotulo));
    const entrada = document.createElement('input');
    entrada.name = `andar-${campo.nome}`;
    entrada.type = campo.tipo;
    entrada.min = campo.nome === 'percentualCirculacao' ? '0' : '0.1';
    entrada.max = campo.nome === 'percentualCirculacao' ? '70' : '1000';
    entrada.step = 'any';
    entrada.required = true;
    entrada.value = campo.valor;
    label.appendChild(entrada);
    grupo.appendChild(label);
  });
  const remover = document.createElement('button');
  remover.type = 'button';
  remover.classList.add('botao-admin', 'botao-excluir', 'remover-andar');
  remover.textContent = 'Remover andar';
  remover.addEventListener('click', () => {
    grupo.remove();
    atualizarTitulosAndares(container);
  });
  grupo.appendChild(remover);
  container.appendChild(grupo);
  atualizarTitulosAndares(container);
}

function atualizarTitulosAndares(container) {
  const grupos = [...container.querySelectorAll('.grupo-andar')];
  grupos.forEach((grupo, indice) => {
    grupo.querySelector('legend').textContent = `Andar ${indice + 1}`;
    grupo.querySelector('.remover-andar').hidden = grupos.length === 1;
  });
}

async function salvarEstacionamento(estacionamento) {
  const editando = Boolean(estacionamento);
  abrirFormularioAdmin(
    editando ? 'Editar estacionamento' : 'Novo estacionamento',
    [
      { nome: 'nome', rotulo: 'Nome', valor: estacionamento?.nome },
      { nome: 'endereco', rotulo: 'Endereço', valor: estacionamento?.endereco },
      { nome: 'cidade', rotulo: 'Cidade', valor: estacionamento?.cidade }
    ],
    async valores => {
      if (!editando) {
        valores.andares = [...adminCampos.querySelectorAll('.grupo-andar')].map(grupo => {
          const andar = Object.fromEntries([...grupo.querySelectorAll('input')].map(entrada => [
            entrada.name.replace('andar-', ''),
            entrada.value
          ]));
          for (const chave of [
            'largura',
            'comprimento',
            'larguraVaga',
            'comprimentoVaga',
            'percentualCirculacao'
          ]) andar[chave] = Number(andar[chave]);
          return andar;
        });
      }
      await requisitarApi(
        editando ? `/estacionamentos/${estacionamento.id}` : '/estacionamentos',
        API_ESTACIONAMENTOS,
        {
          method: editando ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(valores)
        }
      );
      await carregarEstacionamentos();
      document.getElementById('app-status').textContent =
        editando ? 'Estacionamento atualizado.' : 'Estacionamento cadastrado.';
    },
    editando ? undefined : container => {
      const titulo = criarElemento(
        'p',
        'A capacidade é uma estimativa inicial baseada na área e no espaço de circulação; confirme a disposição real das vagas.',
        'explicacao-estimativa'
      );
      const andares = document.createElement('div');
      andares.id = 'lista-andares-form';
      adicionarGrupoAndar(andares, { nome: 'Térreo' });
      const adicionar = document.createElement('button');
      adicionar.type = 'button';
      adicionar.classList.add('botao-admin', 'botao-criar');
      adicionar.textContent = '+ Adicionar andar';
      adicionar.addEventListener('click', () => adicionarGrupoAndar(andares));
      container.append(titulo, andares, adicionar);
    }
  );
}

function salvarVaga(estacionamentoId, vaga) {
  const editando = Boolean(vaga);
  abrirFormularioAdmin(
    editando ? 'Editar vaga' : 'Nova vaga',
    [
      { nome: 'setor', rotulo: 'Setor', valor: vaga?.setor },
      { nome: 'numero', rotulo: 'Número da vaga', valor: vaga?.numero },
      {
        nome: 'status',
        rotulo: 'Status',
        valor: vaga?.status || 'LIVRE',
        opcoes: [
          { valor: 'LIVRE', rotulo: 'Livre' },
          { valor: 'OCUPADA', rotulo: 'Ocupada' }
        ]
      }
    ],
    async valores => {
      const dados = {
        estacionamentoId,
        setor: valores.setor,
        numero: valores.numero,
        status: valores.status
      };
      await requisitarApi(
        editando ? `/vagas/${vaga.id}` : '/vagas',
        API_VAGAS,
        {
          method: editando ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(dados)
        }
      );
      await carregarEstacionamentos();
      document.getElementById('app-status').textContent =
        editando ? 'Vaga atualizada.' : 'Vaga cadastrada.';
    }
  );
}

adminForm.addEventListener('submit', async evento => {
  evento.preventDefault();
  if (!salvarFormularioAdmin) return;

  const botaoSalvar = document.getElementById('salvar-dialogo');
  const valores = Object.fromEntries(
    [...new FormData(adminForm)].filter(([nome]) => !nome.startsWith('andar-'))
  );
  adminCampos.querySelectorAll('input[type="number"]').forEach(entrada => {
    if (!entrada.name.startsWith('andar-')) {
      valores[entrada.name] = Number(entrada.value);
    }
  });
  botaoSalvar.disabled = true;
  adminDialogStatus.textContent = 'Salvando...';
  try {
    await salvarFormularioAdmin(valores);
    adminDialog.close();
  } catch (erro) {
    adminDialogStatus.textContent = erro.message;
    console.error(erro);
  } finally {
    botaoSalvar.disabled = false;
  }
});

function fecharFormularioAdmin() {
  adminDialog.close();
}

document.getElementById('cancelar-dialogo')
  .addEventListener('click', fecharFormularioAdmin);
document.getElementById('fechar-dialogo')
  .addEventListener('click', fecharFormularioAdmin);
document.getElementById('novo-estacionamento')
  .addEventListener('click', () => salvarEstacionamento());

function adicionarAcoesAdmin(estacionamento, registro, card) {
  const acoes = document.createElement('div');
  acoes.classList.add('acoes-admin');
  acoes.append(
    criarBotaoAdmin('Editar estacionamento', 'botao-editar', () => {
      salvarEstacionamento(estacionamento);
    }),
    criarBotaoAdmin('Excluir', 'botao-excluir', async () => {
      if (registro.vagas.length > 0) {
        document.getElementById('app-status').textContent =
          'Remova as vagas deste estacionamento antes de excluí-lo.';
        return;
      }
      if (!window.confirm(`Excluir o estacionamento "${estacionamento.nome}"?`)) return;
      try {
        await requisitarApi(`/estacionamentos/${estacionamento.id}`, API_ESTACIONAMENTOS, {
          method: 'DELETE'
        });
        await carregarEstacionamentos();
        document.getElementById('app-status').textContent = 'Estacionamento excluído.';
      } catch (erro) {
        document.getElementById('app-status').textContent = erro.message;
        console.error(erro);
      }
    }),
    criarBotaoAdmin('+ Nova vaga', 'botao-criar', () => {
      salvarVaga(estacionamento.id);
    })
  );
  card.appendChild(acoes);
}

async function carregarEstacionamentos() {
  registrosEstacionamentos.length = 0;
  lista.replaceChildren(criarElemento('p', 'Carregando estacionamentos...'));
  try {
    const estacionamentos = await requisitarApi('/estacionamentos');
    lista.replaceChildren();
    contadorEstacionamentos.textContent = '';
    if (estacionamentos.length === 0) {
      lista.appendChild(
        criarElemento('p', 'Nenhum estacionamento cadastrado.', 'mensagem-vazia')
      );
      return;
    }
    preencherFiltroCidades(estacionamentos);

    estacionamentos.forEach(estacionamento => {
      const card = document.createElement('article');
      card.classList.add('card');
      const cabecalho = document.createElement('div');
      cabecalho.classList.add('card-cabecalho');
      cabecalho.append(
        criarElemento('span', '⌂', 'icone-estacionamento'),
        criarElemento('h3', estacionamento.nome)
      );
      const local = document.createElement('div');
      local.classList.add('card-local');
      local.append(
        criarElemento('span', `⌖ ${estacionamento.endereco}`),
        criarElemento('span', `◉ ${estacionamento.cidade}`)
      );
      card.append(cabecalho, local);
      const disponibilidade = document.createElement('div');
      disponibilidade.classList.add('disponibilidade');
      disponibilidade.appendChild(
        criarElemento('p', 'Carregando disponibilidade...', 'aviso-disponibilidade')
      );
      card.appendChild(disponibilidade);
      lista.appendChild(card);
      const registro = {
        estacionamento,
        cartao: card,
        disponibilidadeCarregada: false,
        total: 0,
        livres: 0,
        vagas: []
      };
      registrosEstacionamentos.push(registro);
      carregarDisponibilidade(estacionamento.id, disponibilidade);
      if (usuarioGestor && estacionamento.administravel) {
        adicionarAcoesAdmin(estacionamento, registro, card);
      }
    });
    aplicarFiltros();
  } catch (erro) {
    lista.replaceChildren(
      criarElemento('p', 'Não foi possível carregar os estacionamentos.', 'mensagem-vazia')
    );
    contadorEstacionamentos.textContent = '';
    console.error(erro);
  }
}

filtroBusca.addEventListener('input', aplicarFiltros);
filtroCidade.addEventListener('change', aplicarFiltros);
filtroDisponibilidade.addEventListener('change', aplicarFiltros);
document.getElementById('limpar-filtros').addEventListener('click', () => {
  filtroBusca.value = '';
  filtroCidade.value = '';
  filtroDisponibilidade.value = '';
  aplicarFiltros();
  filtroBusca.focus();
});

if (!firebaseConfig?.apiKey || !firebaseConfig?.projectId || !firebaseConfig?.appId) {
  authStatus.textContent =
    'Configure os dados do Firebase em frontend/firebase-config.js antes de usar.';
  authForm.querySelectorAll('input, button').forEach(elemento => {
    elemento.disabled = true;
  });
} else {
  firebase.initializeApp(firebaseConfig);
  const auth = firebase.auth();

  authForm.addEventListener('submit', async evento => {
    evento.preventDefault();
    authStatus.textContent = 'Entrando...';
    const email = authForm.elements.email.value.trim();
    const senha = authForm.elements.password.value;
    try {
      await auth.signInWithEmailAndPassword(email, senha);
      authStatus.textContent = '';
    } catch (erro) {
      authStatus.textContent = mostrarErroFirebase(erro);
    }
  });

  document.getElementById('create-account').addEventListener('click', async () => {
    authStatus.textContent = 'Criando conta...';
    const email = authForm.elements.email.value.trim();
    const senha = authForm.elements.password.value;
    if (!email || !senha) {
      authStatus.textContent = 'Preencha o e-mail e a senha para criar uma conta.';
      return;
    }
    try {
      await auth.createUserWithEmailAndPassword(email, senha);
      authStatus.textContent = '';
    } catch (erro) {
      authStatus.textContent = mostrarErroFirebase(erro);
    }
  });

  document.getElementById('sign-out').addEventListener('click', () => {
    auth.signOut().catch(erro => {
      authStatus.textContent = 'Não foi possível sair da conta.';
      console.error(erro);
    });
  });

  auth.onAuthStateChanged(async usuario => {
    authPanel.hidden = Boolean(usuario);
    appContent.hidden = !usuario;
    document.getElementById('app-status').textContent = '';
    if (usuario) {
      document.getElementById('user-email').textContent = usuario.email || '';
      try {
        const resultadoToken = await usuario.getIdTokenResult(true);
        usuarioAdmin = resultadoToken.claims.admin === true;
        usuarioGestor = usuarioAdmin || resultadoToken.claims.entrepreneur === true;
        ferramentasAdmin.hidden = !usuarioGestor;
        document.getElementById('selo-perfil').textContent =
          usuarioAdmin ? 'ADMINISTRADOR' : 'EMPRESÁRIO APROVADO';
        document.getElementById('novo-estacionamento').hidden = !usuarioGestor;
        await carregarEstacionamentos();
      } catch (erro) {
        usuarioAdmin = false;
        usuarioGestor = false;
        ferramentasAdmin.hidden = true;
        document.getElementById('app-status').textContent =
          'Não foi possível validar seu perfil. Atualize a página ou entre novamente.';
        console.error(erro);
      }
    } else {
      lista.replaceChildren();
      registrosEstacionamentos.length = 0;
      contadorEstacionamentos.textContent = '';
      usuarioAdmin = false;
      usuarioGestor = false;
      ferramentasAdmin.hidden = true;
    }
  });
}
