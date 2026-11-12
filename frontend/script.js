const API_ESTACIONAMENTOS =
  window.VAGASYNC_API_URL || 'http://localhost:3001';
const firebaseConfig = window.VAGASYNC_FIREBASE_CONFIG;
const authPanel = document.getElementById('auth-panel');
const authForm = document.getElementById('auth-form');
const authStatus = document.getElementById('auth-status');
const appContent = document.getElementById('app-content');
const lista = document.getElementById('lista-estacionamentos');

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

async function requisitarApi(caminho) {
  const usuario = firebase.auth().currentUser;
  if (!usuario) throw new Error('Faça login para consultar a API.');

  const token = await usuario.getIdToken();
  const resposta = await fetch(`${API_ESTACIONAMENTOS}${caminho}`, {
    headers: { Authorization: `Bearer ${token}` }
  });
  if (!resposta.ok) {
    const corpo = await resposta.json().catch(() => ({}));
    throw new Error(corpo.mensagem || `A API respondeu com HTTP ${resposta.status}`);
  }
  return resposta.json();
}

async function carregarDisponibilidade(estacionamentoId, area) {
  try {
    const dados = await requisitarApi(
      `/estacionamentos/${estacionamentoId}/disponibilidade`
    );
    area.replaceChildren();
    dados.disponibilidade.setores.forEach(setor => {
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
    if (dados.disponibilidade.setores.length === 0) {
      area.appendChild(criarElemento('p', 'Nenhuma vaga cadastrada.'));
    }
  } catch (erro) {
    area.replaceChildren(
      criarElemento('p', 'Disponibilidade indisponível no momento.')
    );
    console.error(erro);
  }
}

async function carregarEstacionamentos() {
  lista.replaceChildren(criarElemento('p', 'Carregando estacionamentos...'));
  try {
    const estacionamentos = await requisitarApi('/estacionamentos');
    lista.replaceChildren();
    if (estacionamentos.length === 0) {
      lista.appendChild(criarElemento('p', 'Nenhum estacionamento cadastrado.'));
      return;
    }

    estacionamentos.forEach(estacionamento => {
      const card = document.createElement('article');
      card.classList.add('card');
      card.append(
        criarElemento('h3', estacionamento.nome),
        criarElemento('p', estacionamento.endereco),
        criarElemento('p', estacionamento.cidade)
      );
      const disponibilidade = document.createElement('div');
      disponibilidade.classList.add('disponibilidade');
      disponibilidade.appendChild(criarElemento('p', 'Carregando disponibilidade...'));
      card.appendChild(disponibilidade);
      lista.appendChild(card);
      carregarDisponibilidade(estacionamento.id, disponibilidade);
    });
  } catch (erro) {
    lista.replaceChildren(
      criarElemento('p', 'Não foi possível carregar os estacionamentos.')
    );
    console.error(erro);
  }
}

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

  auth.onAuthStateChanged(usuario => {
    authPanel.hidden = Boolean(usuario);
    appContent.hidden = !usuario;
    if (usuario) {
      document.getElementById('user-email').textContent = usuario.email || '';
      carregarEstacionamentos();
    } else {
      lista.replaceChildren();
    }
  });
}
