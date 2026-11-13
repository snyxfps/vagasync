function toRowLabel(index) {
  let number = index + 1;
  let label = '';
  while (number > 0) {
    number -= 1;
    label = String.fromCharCode(65 + (number % 26)) + label;
    number = Math.floor(number / 26);
  }
  return label;
}

function estimateFloor(floor) {
  const {
    nome,
    largura,
    comprimento,
    larguraVaga = 2.5,
    comprimentoVaga = 5,
    percentualCirculacao = 35
  } = floor;

  if (typeof nome !== 'string' || !nome.trim()) {
    throw new Error('Cada andar precisa de um nome');
  }
  const dimensions = [
    largura,
    comprimento,
    larguraVaga,
    comprimentoVaga
  ];
  if (!dimensions.every(value =>
    typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= 1000
  )) {
    throw new Error('As dimensões do terreno e das vagas devem ser maiores que zero');
  }
  if (!Number.isFinite(percentualCirculacao) ||
      percentualCirculacao < 0 || percentualCirculacao > 70) {
    throw new Error('O percentual de circulação deve estar entre 0 e 70');
  }

  const areaTerreno = largura * comprimento;
  const areaVaga = larguraVaga * comprimentoVaga;
  const areaUtil = areaTerreno * (1 - percentualCirculacao / 100);
  const capacidade = Math.floor(areaUtil / areaVaga);
  const vagasPorLinha = Math.floor(largura / larguraVaga);
  if (capacidade > 1000) {
    throw new Error('O limite é de 1.000 vagas estimadas por andar');
  }
  if (capacidade > 0 && vagasPorLinha < 1) {
    throw new Error('A largura do terreno não comporta a largura de uma vaga');
  }

  const vagas = Array.from({ length: capacidade }, (_, index) => {
    const linha = Math.floor(index / vagasPorLinha);
    const numero = (index % vagasPorLinha) + 1;
    return {
      setor: nome.trim(),
      numero: `${toRowLabel(linha)}${numero}`
    };
  });

  return {
    nome: nome.trim(),
    largura,
    comprimento,
    larguraVaga,
    comprimentoVaga,
    percentualCirculacao,
    areaTerreno,
    capacidade,
    vagas
  };
}

module.exports = { estimateFloor };
