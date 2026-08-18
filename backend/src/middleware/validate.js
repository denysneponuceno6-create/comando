/**
 * Middleware genérico de validação com Zod.
 * Garante tipo, formato e tamanho dos dados ANTES de qualquer
 * lógica de negócio — nenhum handler deve confiar em req.body
 * sem que ele já tenha passado por um schema.
 *
 * Uso: router.post('/x', validate(schema), handler)
 * O handler recebe os dados já validados/limpos em req.validated.
 */
function validate(schema, source = 'body') {
  return function (req, res, next) {
    const result = schema.safeParse(req[source]);
    if (!result.success) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Dados inválidos.',
          details: result.error.flatten().fieldErrors,
          requestId: req.id,
        },
      });
    }
    req.validated = result.data;
    next();
  };
}

module.exports = { validate };
