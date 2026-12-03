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
      criarElemento('span', textoVagasLivres(registro?.livres ?? 0))
    );
    area.replaceChildren();
    area.appendChild(titulo);
    if (andares.length > 0) {
      const listaAndares = document.createElement('div');
      listaAndares.classList.add('lista-andares');
      andares.forEach(andar => {
        const grade = andar.linhas && andar.colunas
          ? ` · grade ${andar.linhas} × ${andar.colunas}`
          : '';
        listaAndares.appendChild(criarElemento(
          'span',
          `${andar.nome}${grade} · ${andar.capacidade} vagas`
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
      if (setor.pendentes > 0) {
        resumo.appendChild(
          criarElemento('span', `Pendentes: ${setor.pendentes}`, 'status-pendente')
        );
      }
      bloco.appendChild(resumo);
      area.appendChild(bloco);
    });
    if (setores.length === 0) {
      area.appendChild(criarElemento('p', 'Nenhuma vaga cadastrada.', 'aviso-disponibilidade'));
    }
    renderizarMapa(estacionamentoId, vagas, andares, area, Boolean(podeGerenciar));
    if (podeGerenciar) renderizarControleEmpresario(estacionamentoId, reservas, area);
    atualizarBotoesSolicitar();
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

// ---------------------------------------------------------------------------
// Mapa de vagas estilo cinema: a mesma grade desenhada no cadastro.
// Cliente: clica numa vaga livre para pedir (ou na sua para cancelar).
// Empresário/admin: clica em qualquer vaga para registrar entrada, aprovar,
// recusar ou registrar a saída.
// ---------------------------------------------------------------------------
function estadoDaVaga(vaga) {
  if (vaga.reservadaPorMim) return 'minha';
  if (vaga.status === 'PENDENTE') return 'pendente';
  if (vaga.status === 'OCUPADA') return 'ocupada';
  return 'livre';
}

function descricaoDaVaga(vaga) {
  if (vaga.reservadaPorMim) {
    return vaga.status === 'PENDENTE' ? 'seu pedido, aguardando aprovação' : 'sua vaga, entrada aprovada';
  }
  return { LIVRE: 'livre', PENDENTE: 'pedido pendente', OCUPADA: 'ocupada' }[vaga.status] || vaga.status;
}

function criarCelulaMapa(vaga, estacionamentoId, area, podeGerenciar) {
  const celula = document.createElement('button');
  celula.type = 'button';
  const estado = estadoDaVaga(vaga);
  celula.classList.add('mapa-vaga', `mapa-vaga-${estado}`);
  celula.textContent = vaga.numero;
  celula.title = `${vaga.numero} · ${descricaoDaVaga(vaga)}` +
    (podeGerenciar && vaga.placa ? ` · ${vaga.placa}` : '');
  celula.setAttribute('aria-label', celula.title);

  if (podeGerenciar) {
    celula.addEventListener('click', () => abrirVagaGestor(vaga, estacionamentoId, area));
    return celula;
  }

  if (estado === 'livre') {
    celula.classList.add('botao-solicitar');
    celula.addEventListener('click', () => abrirSolicitacao(estacionamentoId, vaga.id, area, vaga));
  } else if (estado === 'minha' && vaga.status === 'PENDENTE') {
    celula.addEventListener('click', async () => {
      if (!window.confirm(`Cancelar o seu pedido da vaga ${vaga.numero}?`)) return;
      try {
        await requisitarApi(`/reservas/${vaga.reservaId}`, API_VAGAS, { method: 'DELETE' });
        document.getElementById('app-status').textContent = 'Pedido cancelado.';
        await carregarDisponibilidade(estacionamentoId, area);
      } catch (erro) {
        document.getElementById('app-status').textContent = erro.message;
      }
    });
  } else {
    celula.disabled = true;
  }
  return celula;
}

function renderizarMapa(estacionamentoId, vagas, andares, area, podeGerenciar) {
  const mapa = document.createElement('div');
  mapa.classList.add('mapa-estacionamento');
  mapa.appendChild(criarElemento('h4', 'Mapa de vagas'));

  if (vagas.length === 0) {
    mapa.appendChild(criarElemento('p', 'Nenhuma vaga cadastrada.', 'aviso-disponibilidade'));
    area.appendChild(mapa);
    return;
  }

  const legenda = document.createElement('div');
  legenda.classList.add('legenda-mapa');
  [['livre', 'Livre'], ['pendente', 'Pendente'], ['ocupada', 'Ocupada'], ['minha', 'Sua vaga']]
    .forEach(([estado, rotulo]) => {
      const item = criarElemento('span', rotulo);
      item.prepend(criarElemento('i', '', `mapa-vaga-${estado}`));
      legenda.appendChild(item);
    });
  mapa.appendChild(legenda);
  mapa.appendChild(criarElemento(
    'p',
    podeGerenciar
      ? 'Clique numa vaga livre para registrar a entrada de um veículo, ou numa vaga ocupada/pendente para ver a placa e agir.'
      : 'Clique numa vaga livre (verde) para solicitá-la.',
    'instrucao-mapa'
  ));

  // Agrupa as vagas por andar (setor), na ordem em que os andares foram cadastrados.
  const setores = [...new Set([
    ...andares.map(andar => andar.nome),
    ...vagas.map(vaga => vaga.setor)
  ])];
  setores.forEach(setor => {
    const vagasDoSetor = vagas.filter(vaga => vaga.setor === setor);
    if (vagasDoSetor.length === 0) return;
    const andar = andares.find(item => item.nome === setor);
    const bloco = document.createElement('div');
    bloco.classList.add('mapa-andar');
    bloco.appendChild(criarElemento('span', setor, 'mapa-andar-nome'));

    const rolagem = document.createElement('div');
    rolagem.classList.add('mapa-rolagem');
    const grade = document.createElement('div');
    grade.classList.add('mapa-grade');

    const posicionadas = vagasDoSetor.filter(vaga => vaga.linha && vaga.coluna);
    if (andar?.linhas && andar?.colunas && posicionadas.length === vagasDoSetor.length) {
      // Grade fiel ao desenho: posições sem vaga ficam vazias.
      grade.style.gridTemplateColumns = `repeat(${andar.colunas}, var(--tamanho-mapa))`;
      const porPosicao = new Map(posicionadas.map(vaga => [`${vaga.linha}-${vaga.coluna}`, vaga]));
      for (let linha = 1; linha <= andar.linhas; linha += 1) {
        for (let coluna = 1; coluna <= andar.colunas; coluna += 1) {
          const vaga = porPosicao.get(`${linha}-${coluna}`);
          grade.appendChild(vaga
            ? criarCelulaMapa(vaga, estacionamentoId, area, podeGerenciar)
            : criarElemento('span', '', 'mapa-vazio'));
        }
      }
    } else {
      // Vagas antigas sem posição: lado a lado.
      grade.classList.add('mapa-grade-livre');
      vagasDoSetor.forEach(vaga =>
        grade.appendChild(criarCelulaMapa(vaga, estacionamentoId, area, podeGerenciar)));
    }
    rolagem.appendChild(grade);
    bloco.appendChild(rolagem);
    mapa.appendChild(bloco);
  });

  area.appendChild(mapa);
}

// Diálogo do empresário/admin ao clicar numa vaga do mapa.
const vagaDialog = document.getElementById('vaga-dialog');
const vagaDialogConteudo = document.getElementById('vaga-dialog-conteudo');
const vagaDialogStatus = document.getElementById('vaga-dialog-status');

function abrirVagaGestor(vaga, estacionamentoId, area) {
  document.getElementById('vaga-dialog-titulo').textContent = `Vaga ${vaga.numero} · ${vaga.setor}`;
  vagaDialogStatus.textContent = '';
  vagaDialogConteudo.replaceChildren();

  const recarregar = async mensagem => {
    vagaDialog.close();
    document.getElementById('app-status').textContent = mensagem;
    await carregarDisponibilidade(estacionamentoId, area);
  };
  const executar = async (botao, acao) => {
    botao.disabled = true;
    vagaDialogStatus.textContent = '';
    try {
      await acao();
    } catch (erro) {
      vagaDialogStatus.textContent = erro.message;
      botao.disabled = false;
    }
  };
  const botaoAcao = (texto, classe, acao) => {
    const botao = document.createElement('button');
    botao.type = 'button';
    botao.textContent = texto;
    if (classe) botao.classList.add(classe);
    botao.addEventListener('click', () => executar(botao, acao));
    return botao;
  };
  const acoes = document.createElement('div');
  acoes.classList.add('acoes-dialogo');

  if (vaga.status === 'LIVRE') {
    vagaDialogConteudo.appendChild(criarElemento(
      'p', 'Vaga livre. Registre a entrada de um veículo que chegou ao estacionamento.', 'texto-reserva'
    ));
    const label = document.createElement('label');
    label.classList.add('campo-dialogo');
    label.appendChild(criarElemento('span', 'Placa do veículo'));
    const placa = document.createElement('input');
    placa.type = 'text';
    placa.maxLength = 8;
    placa.placeholder = 'ABC1D23';
    placa.autocomplete = 'off';
    label.appendChild(placa);
    vagaDialogConteudo.appendChild(label);
    const registrar = botaoAcao('Registrar entrada', null, async () => {
      await requisitarApi(`/vagas/${vaga.id}/entrada`, API_VAGAS, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ placa: placa.value })
      });
      await recarregar(`Entrada registrada na vaga ${vaga.numero}.`);
    });
    placa.addEventListener('keydown', evento => {
      if (evento.key === 'Enter') {
        evento.preventDefault();
        registrar.click();
      }
    });
    acoes.appendChild(registrar);
    vagaDialogConteudo.appendChild(acoes);
    vagaDialog.showModal();
    placa.focus();
    return;
  }

  if (vaga.reservaId && vaga.statusReserva === 'PENDENTE') {
    vagaDialogConteudo.append(
      criarElemento('p', `Placa: ${vaga.placa}`, 'placa-destaque'),
      criarElemento('p', `Pedido feito pelo app ${tempoDesde(vaga.solicitadaEm)}.`, 'texto-reserva')
    );
    acoes.append(
      botaoAcao('Recusar', 'secundario', async () => {
        await requisitarApi(`/reservas/${vaga.reservaId}/rejeitar`, API_VAGAS, { method: 'POST' });
        await recarregar('Solicitação recusada.');
      }),
      botaoAcao('Aprovar entrada', null, async () => {
        await requisitarApi(`/reservas/${vaga.reservaId}/aprovar`, API_VAGAS, { method: 'POST' });
        await recarregar('Entrada aprovada.');
      })
    );
  } else if (vaga.reservaId && vaga.statusReserva === 'APROVADA') {
    vagaDialogConteudo.append(
      criarElemento('p', `Placa: ${vaga.placa}`, 'placa-destaque'),
      criarElemento(
        'p',
        `${vaga.origem === 'BALCAO' ? 'Entrada pelo balcão' : 'Cliente do app'} · no local ${tempoDesde(vaga.entradaEm)}.`,
        'texto-reserva'
      )
    );
    acoes.appendChild(botaoAcao('Registrar saída', null, async () => {
      const resultado = await requisitarApi(`/reservas/${vaga.reservaId}/saida`, API_VAGAS, {
        method: 'POST'
      });
      await recarregar(
        `Saída registrada. Permanência: ${formatarDuracao(resultado.duration_seconds)}.`
      );
    }));
  } else {
    // Ocupada sem registro de veículo (ex.: marcada manualmente).
    vagaDialogConteudo.appendChild(criarElemento(
      'p', 'Vaga marcada como ocupada, sem veículo registrado.', 'texto-reserva'
    ));
    acoes.appendChild(botaoAcao('Liberar vaga', null, async () => {
      await requisitarApi(`/vagas/${vaga.id}/status`, API_VAGAS, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'LIVRE' })
      });
      await recarregar(`Vaga ${vaga.numero} liberada.`);
    }));
  }
  vagaDialogConteudo.appendChild(acoes);
  vagaDialog.showModal();
}

function tempoDesde(data) {
  if (!data) return '';
  const minutos = Math.max(0, Math.floor((Date.now() - new Date(data).getTime()) / 60000));
  if (minutos < 1) return 'há menos de 1 min';
  return `há ${formatarDuracao(minutos * 60)}`;
}

document.getElementById('fechar-vaga-dialog')
  .addEventListener('click', () => vagaDialog.close());

function textoVagasLivres(quantidade) {
  return quantidade === 1 ? '1 vaga livre' : `${quantidade} vagas livres`;
}

// Cada usuário só pode ter um pedido ativo: enquanto houver um, os botões
// "Solicitar" de todos os estacionamentos ficam desabilitados.
function atualizarBotoesSolicitar() {
  const possuiPedidoAtivo = registrosEstacionamentos.some(registro =>
    registro.vagas.some(vaga => vaga.reservadaPorMim));
  lista.querySelectorAll('.botao-solicitar').forEach(botao => {
    botao.dataset.tituloOriginal ??= botao.title;
    botao.disabled = possuiPedidoAtivo;
    botao.title = possuiPedidoAtivo
      ? 'Você já tem um pedido ou vaga ativa. Cancele ou finalize antes de pedir outra.'
      : botao.dataset.tituloOriginal;
  });
}

function abrirSolicitacao(estacionamentoId, vagaId, area, vaga) {
  document.getElementById('reserva-dialog-titulo').textContent = vaga
    ? `Vaga ${vaga.numero} (${vaga.setor}): informe a placa`
    : 'Informe a placa do veículo';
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
            `Saída registrada. Permanência: ${formatarDuracao(resultado.duration_seconds)}.`;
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

// ---------------------------------------------------------------------------
// Mapa de vagas por andar: o admin informa quantas vagas cabem na vertical e
// na horizontal, e clica nos quadrados onde não existe vaga para apagá-los.
// ---------------------------------------------------------------------------
const MAX_LINHAS = 26;
const MAX_COLUNAS = 40;
let pintandoGrade = null; // valor aplicado ao arrastar o mouse sobre a grade

document.addEventListener('pointerup', () => { pintandoGrade = null; });

function rotuloVaga(linha, coluna) {
  return `${String.fromCharCode(65 + linha)}${coluna + 1}`;
}

function limitarNumero(valor, minimo, maximo) {
  const numero = Math.trunc(Number(valor));
  if (!Number.isFinite(numero)) return minimo;
  return Math.min(maximo, Math.max(minimo, numero));
}

function criarCampoNumero(nome, rotulo, valor, maximo) {
  const label = document.createElement('label');
  label.classList.add('campo-dialogo');
  label.appendChild(criarElemento('span', rotulo));
  const entrada = document.createElement('input');
  entrada.name = nome;
  entrada.type = 'number';
  entrada.min = '1';
  entrada.max = String(maximo);
  entrada.step = '1';
  entrada.required = true;
  entrada.value = valor;
  label.appendChild(entrada);
  return { label, entrada };
}

function adicionarGrupoAndar(container, valores = {}) {
  const grupo = document.createElement('fieldset');
  grupo.classList.add('grupo-andar');
  const titulo = document.createElement('legend');
  grupo.appendChild(titulo);

  const nomeLabel = document.createElement('label');
  nomeLabel.classList.add('campo-dialogo');
  nomeLabel.appendChild(criarElemento('span', 'Nome do andar'));
  const nome = document.createElement('input');
  nome.name = 'andar-nome';
  nome.required = true;
  nome.value = valores.nome || '';
  nomeLabel.appendChild(nome);

  const dimensoes = document.createElement('div');
  dimensoes.classList.add('dimensoes-andar');
  const linhas = criarCampoNumero(
    'andar-linhas', 'Vagas na vertical', valores.linhas || 5, MAX_LINHAS
  );
  const colunas = criarCampoNumero(
    'andar-colunas', 'Vagas na horizontal', valores.colunas || 10, MAX_COLUNAS
  );
  dimensoes.append(linhas.label, colunas.label);

  const instrucao = criarElemento(
    'p',
    'Clique nos quadrados onde não existe vaga para apagá-los (clique de novo para restaurar). Segure e arraste para apagar vários.',
    'instrucao-grade'
  );
  const atalhos = document.createElement('div');
  atalhos.classList.add('atalhos-grade');
  const contador = criarElemento('strong', '', 'contador-grade');
  const marcarTodas = criarBotaoAdmin('Marcar todas', 'botao-editar', () => preencher(true));
  const apagarTodas = criarBotaoAdmin('Apagar todas', 'botao-excluir', () => preencher(false));
  atalhos.append(contador, marcarTodas, apagarTodas);

  const rolagem = document.createElement('div');
  rolagem.classList.add('grade-rolagem');
  const grade = document.createElement('div');
  grade.classList.add('grade-andar');
  grade.setAttribute('role', 'group');
  rolagem.appendChild(grade);

  // Estado da grade: true = vaga, false = sem vaga.
  let mapa = [];

  function atualizarContador() {
    const total = mapa.flat().filter(Boolean).length;
    contador.textContent = `${total} ${total === 1 ? 'vaga' : 'vagas'} neste andar`;
    contador.classList.toggle('contador-vazio', total === 0);
    atualizarTotalGeral(container);
  }

  function aplicarCelula(botao, linha, coluna, valor) {
    mapa[linha][coluna] = valor;
    botao.classList.toggle('vaga-apagada', !valor);
    botao.setAttribute('aria-pressed', String(valor));
    botao.title = `${rotuloVaga(linha, coluna)}: ${valor ? 'vaga' : 'sem vaga'}`;
  }

  function desenhar() {
    const totalLinhas = limitarNumero(linhas.entrada.value, 1, MAX_LINHAS);
    const totalColunas = limitarNumero(colunas.entrada.value, 1, MAX_COLUNAS);
    // Mantém o que já foi marcado quando o tamanho da grade muda.
    mapa = Array.from({ length: totalLinhas }, (_, l) =>
      Array.from({ length: totalColunas }, (_, c) => mapa[l]?.[c] ?? true));

    grade.style.gridTemplateColumns = `repeat(${totalColunas}, var(--tamanho-vaga))`;
    grade.setAttribute('aria-label', `Mapa do andar: ${totalLinhas} × ${totalColunas}`);
    grade.replaceChildren();
    mapa.forEach((fileira, linha) => {
      fileira.forEach((valor, coluna) => {
        const celula = document.createElement('button');
        celula.type = 'button';
        celula.classList.add('celula-vaga');
        celula.textContent = rotuloVaga(linha, coluna);
        aplicarCelula(celula, linha, coluna, valor);
        celula.addEventListener('pointerdown', evento => {
          evento.preventDefault();
          pintandoGrade = !mapa[linha][coluna];
          aplicarCelula(celula, linha, coluna, pintandoGrade);
          atualizarContador();
        });
        celula.addEventListener('pointerenter', () => {
          if (pintandoGrade === null) return;
          aplicarCelula(celula, linha, coluna, pintandoGrade);
          atualizarContador();
        });
        // Teclado: Enter/Espaço disparam "click" sem pointerdown.
        celula.addEventListener('click', evento => {
          if (evento.detail !== 0) return;
          aplicarCelula(celula, linha, coluna, !mapa[linha][coluna]);
          atualizarContador();
        });
        grade.appendChild(celula);
      });
    });
    atualizarContador();
  }

  function preencher(valor) {
    mapa = mapa.map(fileira => fileira.map(() => valor));
    desenhar();
  }

  linhas.entrada.addEventListener('input', desenhar);
  colunas.entrada.addEventListener('input', desenhar);

  const remover = criarBotaoAdmin('Remover andar', 'botao-excluir', () => {
    grupo.remove();
    atualizarTitulosAndares(container);
  });
  remover.classList.add('remover-andar');

  grupo.append(nomeLabel, dimensoes, instrucao, atalhos, rolagem, remover);
  grupo.lerAndar = () => ({
    nome: nome.value.trim(),
    linhas: mapa.length,
    colunas: mapa[0].length,
    mapa: mapa.map(fileira => [...fileira])
  });
  container.appendChild(grupo);
  desenhar();
  atualizarTitulosAndares(container);
}

function atualizarTitulosAndares(container) {
  const grupos = [...container.querySelectorAll('.grupo-andar')];
  grupos.forEach((grupo, indice) => {
    grupo.querySelector('legend').textContent = `Andar ${indice + 1}`;
    grupo.querySelector('.remover-andar').hidden = grupos.length === 1;
  });
  atualizarTotalGeral(container);
}

function atualizarTotalGeral(container) {
  const total = document.getElementById('total-vagas-form');
  if (!total) return;
  const soma = [...container.querySelectorAll('.celula-vaga')]
    .filter(celula => !celula.classList.contains('vaga-apagada')).length;
  total.textContent = `Total do estacionamento: ${soma} ${soma === 1 ? 'vaga' : 'vagas'}`;
}

// Campo "Empresário responsável" (somente para o admin).
async function criarCampoResponsavel(valorAtual) {
  const label = document.createElement('label');
  label.classList.add('campo-dialogo');
  label.appendChild(criarElemento('span', 'Empresário responsável'));
  const select = document.createElement('select');
  select.name = 'responsavelUid';
  const nenhum = criarElemento('option', 'Sem responsável (só o admin gerencia)');
  nenhum.value = '';
  select.appendChild(nenhum);
  const ajuda = criarElemento('small', '', 'ajuda-campo');
  label.append(select, ajuda);

  try {
    const usuarios = await requisitarApi('/usuarios');
    const empresarios = usuarios.filter(usuario => usuario.perfil === 'EMPRESARIO');
    empresarios.forEach(usuario => {
      const opcao = criarElemento('option', usuario.email || usuario.uid);
      opcao.value = usuario.uid;
      select.appendChild(opcao);
    });
    if (empresarios.length === 0) {
      ajuda.textContent = 'Nenhum empresário cadastrado. Defina o perfil na aba "Usuários".';
    }
  } catch (erro) {
    ajuda.textContent = 'Não foi possível carregar os empresários.';
    console.error(erro);
  }
  select.value = valorAtual || '';
  return label;
}

async function salvarEstacionamento(estacionamento) {
  const editando = Boolean(estacionamento);
  adminDialog.classList.toggle('dialog-largo', !editando);
  const campoResponsavel = usuarioAdmin
    ? await criarCampoResponsavel(estacionamento?.responsavelUid)
    : null;

  abrirFormularioAdmin(
    editando ? 'Editar estacionamento' : 'Novo estacionamento',
    [
      { nome: 'nome', rotulo: 'Nome', valor: estacionamento?.nome },
      { nome: 'endereco', rotulo: 'Endereço', valor: estacionamento?.endereco },
      { nome: 'cidade', rotulo: 'Cidade', valor: estacionamento?.cidade }
    ],
    async valores => {
      const responsavelUid = valores.responsavelUid || null;
      delete valores.responsavelUid;

      if (!editando) {
        valores.andares = [...adminCampos.querySelectorAll('.grupo-andar')]
          .map(grupo => grupo.lerAndar());
        valores.responsavelUid = responsavelUid;
        await requisitarApi('/estacionamentos', API_ESTACIONAMENTOS, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(valores)
        });
      } else {
        await requisitarApi(`/estacionamentos/${estacionamento.id}`, API_ESTACIONAMENTOS, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(valores)
        });
        if (usuarioAdmin && responsavelUid !== (estacionamento.responsavelUid || null)) {
          await requisitarApi(
            `/estacionamentos/${estacionamento.id}/responsavel`,
            API_ESTACIONAMENTOS,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ responsavelUid })
            }
          );
        }
      }
      await carregarEstacionamentos();
      document.getElementById('app-status').textContent =
        editando ? 'Estacionamento atualizado.' : 'Estacionamento cadastrado.';
    },
    container => {
      if (campoResponsavel) container.appendChild(campoResponsavel);
      if (editando) return;

      const explicacao = criarElemento(
        'p',
        'Para cada andar, informe quantas vagas cabem na vertical e na horizontal. Depois apague os quadrados onde não existe vaga: o número de vagas é exatamente o que ficar marcado.',
        'explicacao-estimativa'
      );
      const andares = document.createElement('div');
      andares.id = 'lista-andares-form';
      const total = criarElemento('p', '', 'total-vagas-form');
      total.id = 'total-vagas-form';
      const adicionar = criarBotaoAdmin('+ Adicionar andar', 'botao-criar', () => {
        const proximo = andares.querySelectorAll('.grupo-andar').length;
        adicionarGrupoAndar(andares, { nome: proximo === 0 ? 'Térreo' : `${proximo}º Andar` });
      });
      container.append(explicacao, andares, adicionar, total);
      adicionarGrupoAndar(andares, { nome: 'Térreo' });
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
  acoes.appendChild(
    criarBotaoAdmin('Editar estacionamento', 'botao-editar', () => {
      salvarEstacionamento(estacionamento);
    })
  );
  // Só o admin exclui estacionamentos; o empresário edita os dele.
  if (usuarioAdmin) acoes.appendChild(
    criarBotaoAdmin('Excluir', 'botao-excluir', async () => {
      const quantidade = registro.vagas.length;
      const detalhe = quantidade > 0
        ? ` e as suas ${quantidade} ${quantidade === 1 ? 'vaga' : 'vagas'}`
        : '';
      if (!window.confirm(
        `Excluir o estacionamento "${estacionamento.nome}"${detalhe}? Isso não pode ser desfeito.`
      )) return;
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
      if (usuarioAdmin) {
        local.appendChild(criarElemento(
          'span',
          `⚑ Responsável: ${estacionamento.responsavelEmail || 'nenhum (só o admin gerencia)'}`,
          estacionamento.responsavelEmail ? 'responsavel-definido' : 'responsavel-vazio'
        ));
      }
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

// ---------------------------------------------------------------------------
// Painel por perfil: admin (abas Estacionamentos/Usuários), empresário e cliente
// ---------------------------------------------------------------------------
const abasAdmin = document.getElementById('abas-admin');
const abaBotaoEstacionamentos = document.getElementById('aba-botao-estacionamentos');
const abaBotaoUsuarios = document.getElementById('aba-botao-usuarios');
const abaEstacionamentos = document.getElementById('aba-estacionamentos');
const painelUsuarios = document.getElementById('painel-usuarios');
const listaUsuarios = document.getElementById('lista-usuarios');
const usuariosStatus = document.getElementById('usuarios-status');

function configurarPainelPorPerfil() {
  ferramentasAdmin.hidden = !usuarioGestor;
  abasAdmin.hidden = !usuarioAdmin;
  document.getElementById('novo-estacionamento').hidden = !usuarioAdmin;
  document.getElementById('selo-perfil').textContent =
    usuarioAdmin ? 'ADMINISTRADOR' : 'EMPRESÁRIO';
  document.getElementById('titulo-ferramentas').textContent =
    usuarioAdmin ? 'Gerenciar estacionamentos' : 'Meus estacionamentos';
  document.getElementById('descricao-ferramentas').textContent = usuarioAdmin
    ? 'Cadastre estacionamentos, desenhe o mapa de vagas e defina o empresário responsável por cada um.'
    : 'Gerencie as vagas, aprove pedidos e registre entradas e saídas dos estacionamentos sob sua responsabilidade.';
  mostrarAba('estacionamentos');
}

function mostrarAba(aba) {
  const usuarios = aba === 'usuarios' && usuarioAdmin;
  abaEstacionamentos.hidden = usuarios;
  painelUsuarios.hidden = !usuarios;
  abaBotaoEstacionamentos.setAttribute('aria-selected', String(!usuarios));
  abaBotaoUsuarios.setAttribute('aria-selected', String(usuarios));
  if (usuarios) carregarUsuarios();
}

abaBotaoEstacionamentos.addEventListener('click', () => mostrarAba('estacionamentos'));
abaBotaoUsuarios.addEventListener('click', () => mostrarAba('usuarios'));
document.getElementById('atualizar-usuarios').addEventListener('click', () => carregarUsuarios());

async function carregarUsuarios() {
  listaUsuarios.replaceChildren(criarElemento('p', 'Carregando usuários...', 'aviso-disponibilidade'));
  try {
    const usuarios = await requisitarApi('/usuarios');
    listaUsuarios.replaceChildren();
    if (usuarios.length === 0) {
      listaUsuarios.appendChild(criarElemento('p', 'Nenhum usuário cadastrado.', 'mensagem-vazia'));
      return;
    }
    usuarios.forEach(usuario => listaUsuarios.appendChild(criarLinhaUsuario(usuario)));
  } catch (erro) {
    listaUsuarios.replaceChildren(
      criarElemento('p', 'Não foi possível carregar os usuários.', 'mensagem-vazia')
    );
    console.error(erro);
  }
}

function criarLinhaUsuario(usuario) {
  const linha = document.createElement('article');
  linha.classList.add('usuario-item');

  const identificacao = document.createElement('div');
  identificacao.classList.add('usuario-identificacao');
  identificacao.appendChild(criarElemento('strong', usuario.email || usuario.uid));
  const locais = usuario.estacionamentos.map(e => e.nome).join(', ');
  identificacao.appendChild(criarElemento(
    'span',
    usuario.admin
      ? 'Acesso total: gerencia estacionamentos, responsáveis e perfis'
      : usuario.perfil === 'EMPRESARIO'
        ? `Responsável por: ${locais || 'nenhum estacionamento ainda'}`
        : 'Pode consultar e solicitar vagas'
  ));

  const perfil = usuario.admin
    ? criarElemento('span', 'Administrador', 'selo-perfil-admin')
    : usuario.perfil === 'EMPRESARIO'
      ? criarElemento('span', 'Empresário', 'selo-perfil-empresario')
      : criarElemento('span', 'Cliente', 'selo-perfil-cliente');

  linha.append(identificacao, perfil);

  if (!usuario.admin) {
    const tornarEmpresario = usuario.perfil !== 'EMPRESARIO';
    const botao = criarBotaoAdmin(
      tornarEmpresario ? 'Tornar empresário' : 'Tornar cliente',
      tornarEmpresario ? 'botao-criar' : 'botao-excluir',
      async () => {
        const novoPerfil = tornarEmpresario ? 'EMPRESARIO' : 'CLIENTE';
        const nome = usuario.email || usuario.uid;
        if (!window.confirm(
          tornarEmpresario
            ? `Tornar ${nome} empresário?`
            : `Voltar ${nome} para cliente? Ele deixa de gerenciar estacionamentos.`
        )) return;
        botao.disabled = true;
        try {
          await requisitarApi(
            `/usuarios/${encodeURIComponent(usuario.uid)}/perfil`,
            API_ESTACIONAMENTOS,
            {
              method: 'PUT',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ perfil: novoPerfil })
            }
          );
          usuariosStatus.textContent = tornarEmpresario
            ? `${nome} agora é empresário. Defina-o como responsável ao editar um estacionamento.`
            : `${nome} voltou a ser cliente.`;
          await carregarUsuarios();
        } catch (erro) {
          usuariosStatus.textContent = erro.message;
          botao.disabled = false;
        }
      }
    );
    linha.appendChild(botao);
  }
  return linha;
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
        // Renova o token (claim de admin atualizada) e lê o perfil do banco.
        await usuario.getIdToken(true);
        const perfil = await requisitarApi('/usuarios/me');
        usuarioAdmin = perfil.admin === true;
        usuarioGestor = usuarioAdmin || perfil.perfil === 'EMPRESARIO';
        configurarPainelPorPerfil();
        await carregarEstacionamentos();
      } catch (erro) {
        usuarioAdmin = false;
        usuarioGestor = false;
        configurarPainelPorPerfil();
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
      configurarPainelPorPerfil();
    }
  });
}
