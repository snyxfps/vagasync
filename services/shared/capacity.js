// Mapa de vagas de um andar.
//
// O admin informa quantas vagas cabem na vertical (fileiras) e na horizontal
// (colunas) e marca, numa grade, quais posições são vagas de verdade. Cada
// posição marcada vira uma vaga com etiqueta "fileira + coluna" (A1, A2, B1...),
// então a etiqueta corresponde à posição física no andar.

const MAX_LINHAS = 26; // A–Z
const MAX_COLUNAS = 40;
const MAX_VAGAS_POR_ANDAR = 1000;

function toRowLabel(index) {
  return String.fromCharCode(65 + index);
}

function buildFloorLayout(floor) {
  const { nome, linhas, colunas, mapa } = floor || {};

  if (typeof nome !== 'string' || !nome.trim()) {
    throw new Error('Cada andar precisa de um nome');
  }
  if (!Number.isInteger(linhas) || linhas < 1 || linhas > MAX_LINHAS) {
    throw new Error(`As vagas na vertical devem ser de 1 a ${MAX_LINHAS}`);
  }
  if (!Number.isInteger(colunas) || colunas < 1 || colunas > MAX_COLUNAS) {
    throw new Error(`As vagas na horizontal devem ser de 1 a ${MAX_COLUNAS}`);
  }
  if (!Array.isArray(mapa) || mapa.length !== linhas || !mapa.every(linha =>
    Array.isArray(linha) && linha.length === colunas &&
    linha.every(posicao => typeof posicao === 'boolean')
  )) {
    throw new Error('O mapa do andar deve ter uma marcação para cada posição da grade');
  }

  const setor = nome.trim();
  const vagas = [];
  mapa.forEach((linha, indiceLinha) => {
    linha.forEach((ehVaga, indiceColuna) => {
      if (!ehVaga) return;
      vagas.push({
        setor,
        numero: `${toRowLabel(indiceLinha)}${indiceColuna + 1}`,
        linha: indiceLinha + 1,
        coluna: indiceColuna + 1
      });
    });
  });

  if (vagas.length === 0) {
    throw new Error(`O andar "${setor}" precisa ter pelo menos uma vaga`);
  }
  if (vagas.length > MAX_VAGAS_POR_ANDAR) {
    throw new Error('O limite é de 1.000 vagas por andar');
  }

  return {
    nome: setor,
    linhas,
    colunas,
    capacidade: vagas.length,
    vagas
  };
}

module.exports = {
  buildFloorLayout,
  MAX_LINHAS,
  MAX_COLUNAS,
  MAX_VAGAS_POR_ANDAR
};
