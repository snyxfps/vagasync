// Converte a operação de aplicação em uma resposta HTTP.
// Os services recebem apenas dados, sem depender de objetos do Express.
function adaptar(operacao) {
  return async (req, res) => {
    const resultado = await operacao({
      body: req.body,
      params: req.params,
      user: req.user,
      estacionamentoId: req.estacionamentoId,
      authorization: req.get('authorization')
    });
    if (resultado.status === 204) return res.status(204).send();
    return res.status(resultado.status).json(resultado.data);
  };
}
module.exports = { adaptar };
