const baseUrl = process.env.VAGAS_SERVICE_URL || 'http://vagas:3002';

async function consultarDisponibilidade(id, authorization) {
  const resposta = await fetch(`${baseUrl}/vagas/estacionamento/${id}/resumo-setores`, { headers: { Authorization: authorization } });
  if (!resposta.ok) throw new Error(`Vagas service retornou HTTP ${resposta.status}`);
  return resposta.json();
}

module.exports = { consultarDisponibilidade };
