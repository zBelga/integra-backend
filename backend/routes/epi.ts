/**
 * Segurança — Ficha de EPI.
 *
 * Três coisas vivem aqui:
 *   catálogo  — os EPIs que a empresa usa (descrição + CA)
 *   grupos    — "Ajudante", "Eletricista"... e o kit de cada um
 *   mapa      — qual função do Efetivo cai em qual grupo
 *
 * Com isso a tela de gerar a ficha já sabe o que a pessoa recebe assim que
 * você escolhe o colaborador. O PDF é montado no navegador.
 */
import { Router, Request, Response } from 'express';
import { queryRows, executeQuery } from '../db.js';
import { exigirTela, exigirAlgumaTela, empresaDoPedido } from '../utils/permissoes.js';

const router = Router();

const TELA = 'seguranca.epis';
const podeVer = exigirTela(TELA, 'ver');
const podeEditar = exigirTela(TELA, 'editar');

/** Chave de comparação de função: sem acento, maiúscula, sem espaço duplicado. */
function chaveFuncao(s: string): string {
  return String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase().replace(/\s+/g, ' ').trim();
}

function novoId(prefixo: string): string {
  return `${prefixo}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

// ─────────────────────────────────────────────────────────────
// GET /api/epi/config — tudo que as telas precisam, de uma vez
// ─────────────────────────────────────────────────────────────
// Config (grupos, kits, catálogo) alimenta também o gerador de fichas
router.get('/config', exigirAlgumaTela([TELA, 'gerador.documentos']), async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);

    const [grupos, kit, mapa, catalogo] = await Promise.all([
      queryRows('SELECT id, nome, ordem FROM epi_grupos WHERE empresa_id = ? ORDER BY ordem, nome', [empresa]),
      queryRows('SELECT id, grupo_id, qtde, ca, descricao, ordem FROM epi_kit WHERE empresa_id = ? ORDER BY ordem', [empresa]),
      queryRows('SELECT id, funcao, grupo_id FROM epi_funcao_grupo WHERE empresa_id = ? ORDER BY funcao', [empresa]),
      queryRows("SELECT id, descricao, ca FROM epi_catalogo WHERE empresa_id = ? AND status = 'ativo' ORDER BY descricao", [empresa]),
    ]);

    const porGrupo: Record<string, any[]> = {};
    (kit as any[]).forEach(i => {
      (porGrupo[i.grupo_id] = porGrupo[i.grupo_id] || []).push({
        id: i.id, qtde: Number(i.qtde) || 1, ca: i.ca || '', descricao: i.descricao,
      });
    });

    res.json({
      success: true,
      data: {
        grupos: (grupos as any[]).map(g => ({ ...g, itens: porGrupo[g.id] || [] })),
        mapa: (mapa as any[]).map(m => ({ ...m, chave: chaveFuncao(m.funcao) })),
        catalogo,
      },
    });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao carregar a configuração de EPI.' });
  }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/epi/grupos/:id/kit — substitui o kit do grupo
// ─────────────────────────────────────────────────────────────
router.put('/grupos/:id/kit', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const grupoId = String(req.params.id);

    const grupo = await queryRows('SELECT id FROM epi_grupos WHERE id = ? AND empresa_id = ?', [grupoId, empresa]);
    if (!grupo.length) return res.status(404).json({ success: false, error: 'Grupo não encontrado.' });

    const itens = Array.isArray(req.body?.itens) ? req.body.itens : [];
    for (const i of itens) {
      if (!String(i?.descricao || '').trim()) {
        return res.status(400).json({ success: false, error: 'Todo item precisa de descrição.' });
      }
    }

    // Reescreve o kit inteiro: apaga e grava de novo, na ordem recebida.
    await executeQuery('DELETE FROM epi_kit WHERE grupo_id = ? AND empresa_id = ?', [grupoId, empresa]);

    let ordem = 0;
    for (const i of itens) {
      await executeQuery(
        `INSERT INTO epi_kit (id, empresa_id, grupo_id, qtde, ca, descricao, ordem, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [novoId('epik'), empresa, grupoId, Number(i.qtde) || 1,
         String(i.ca || '').trim(), String(i.descricao).trim(), ordem++]
      );
    }

    res.json({ success: true, message: `Kit salvo com ${itens.length} ite${itens.length === 1 ? 'm' : 'ns'}.` });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao salvar o kit.' });
  }
});

// ─────────────────────────────────────────────────────────────
// PUT /api/epi/mapa — qual função cai em qual grupo
// ─────────────────────────────────────────────────────────────
router.put('/mapa', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const funcao = String(req.body?.funcao || '').trim();
    const grupoId = String(req.body?.grupo_id || '').trim();
    if (!funcao) return res.status(400).json({ success: false, error: 'Informe a função.' });

    const existente = await queryRows(
      'SELECT id FROM epi_funcao_grupo WHERE empresa_id = ? AND UPPER(TRIM(funcao)) = ?',
      [empresa, funcao.toUpperCase()]
    );

    // Sem grupo = desvincula a função
    if (!grupoId) {
      if (existente.length) {
        await executeQuery('DELETE FROM epi_funcao_grupo WHERE id = ?', [existente[0].id]);
      }
      return res.json({ success: true, message: 'Função desvinculada.' });
    }

    const grupo = await queryRows('SELECT id FROM epi_grupos WHERE id = ? AND empresa_id = ?', [grupoId, empresa]);
    if (!grupo.length) return res.status(404).json({ success: false, error: 'Grupo não encontrado.' });

    if (existente.length) {
      await executeQuery(
        'UPDATE epi_funcao_grupo SET grupo_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
        [grupoId, existente[0].id]
      );
    } else {
      await executeQuery(
        `INSERT INTO epi_funcao_grupo (id, empresa_id, funcao, grupo_id, created_at, updated_at)
         VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [novoId('epif'), empresa, funcao, grupoId]
      );
    }

    res.json({ success: true, message: 'Função vinculada.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao vincular a função.' });
  }
});

// ─────────────────────────────────────────────────────────────
// POST /api/epi/catalogo — novo EPI no catálogo
// ─────────────────────────────────────────────────────────────
router.post('/catalogo', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const descricao = String(req.body?.descricao || '').trim();
    const ca = String(req.body?.ca || '').trim();
    const categoria = categoriaValida(req.body?.categoria) || categoriaDoEpi(descricao);
    if (!descricao) return res.status(400).json({ success: false, error: 'Informe o nome do EPI.' });

    const igual = await queryRows(
      `SELECT id, status FROM epi_catalogo
        WHERE empresa_id = ? AND UPPER(TRIM(descricao)) = ? AND UPPER(TRIM(COALESCE(ca,''))) = ?`,
      [empresa, descricao.toUpperCase(), ca.toUpperCase()]
    );
    if (igual.length) {
      const ativo = igual.find((x: any) => x.status === 'ativo');
      if (ativo) return res.status(400).json({ success: false, error: 'Esse EPI já está cadastrado com esse mesmo CA.' });
      // Estava excluído: volta à lista com o mesmo cadastro (e o histórico continua)
      await executeQuery(
        "UPDATE epi_catalogo SET status = 'ativo', categoria = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND empresa_id = ?",
        [categoria, igual[0].id, empresa]
      );
      return res.json({ success: true, message: 'EPI reativado.', data: { id: igual[0].id, descricao, ca, categoria } });
    }

    const id = novoId('epic');
    await executeQuery(
      `INSERT INTO epi_catalogo (id, empresa_id, descricao, ca, categoria, status, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 'ativo', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [id, empresa, descricao, ca, categoria]
    );
    res.json({ success: true, message: 'EPI cadastrado.', data: { id, descricao, ca, categoria } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao cadastrar o EPI.' });
  }
});

// ─────────────────────────────────────────────────────────────
// ESTOQUES DE EPI — cada estoque (ex.: "Estoque obra 075") tem seu saldo,
// seus mínimos e seu histórico de entradas e saídas.
// ─────────────────────────────────────────────────────────────

/** Categoria da tela de estoque, pelo nome do EPI. Tudo que não bate cai em "Outros". */
export const CATEGORIAS_EPI = ['Capacete', 'Óculos', 'Uniforme', 'Botas', 'Outros'] as const;
export function categoriaDoEpi(descricao: string): string {
  const d = String(descricao || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  if (/capacete/.test(d)) return 'Capacete';
  if (/oculos/.test(d)) return 'Óculos';
  if (/bot(a|ina|inas|as)\b/.test(d)) return 'Botas';
  if (/uniforme|camisa|calca|macacao/.test(d)) return 'Uniforme';
  return 'Outros';
}

/** Devolve a categoria se for uma das cinco válidas; senão, null. */
export function categoriaValida(c: unknown): string | null {
  const v = String(c || '').trim();
  return (CATEGORIAS_EPI as readonly string[]).includes(v) ? v : null;
}

/** Categoria gravada no cadastro; sem ela, cai na classificação pelo nome. */
export function categoriaDoRegistro(row: any): string {
  return categoriaValida(row?.categoria) || categoriaDoEpi(row?.descricao);
}

function situacaoEstoque(saldo: number, minimo: number): 'zerado' | 'abaixo' | 'ok' {
  if (saldo <= 0) return 'zerado';
  if (minimo > 0 && saldo < minimo) return 'abaixo';
  return 'ok';
}

/** Confere se o estoque existe na empresa. Devolve o id ou null. */
async function estoqueValido(empresa: string, estoqueId: string): Promise<string | null> {
  if (!estoqueId) return null;
  const achado = await queryRows('SELECT id FROM epi_estoques WHERE id = ? AND empresa_id = ?', [estoqueId, empresa]);
  return achado.length ? estoqueId : null;
}

// GET /api/epi/estoques — lista os estoques com quantos itens precisam de atenção
router.get('/estoques', podeVer, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const [estoques, catalogo, saldos] = await Promise.all([
      queryRows('SELECT id, nome FROM epi_estoques WHERE empresa_id = ? ORDER BY nome', [empresa]),
      queryRows("SELECT id FROM epi_catalogo WHERE empresa_id = ? AND status = 'ativo'", [empresa]),
      queryRows('SELECT estoque_id, epi_id, saldo, minimo FROM epi_estoque WHERE empresa_id = ?', [empresa]),
    ]);

    const totalEpis = (catalogo as any[]).length;
    const lista = (estoques as any[]).map(e => {
      const deste = (saldos as any[]).filter(x => x.estoque_id === e.id);
      const ok = deste.filter(x => situacaoEstoque(Number(x.saldo) || 0, Number(x.minimo) || 0) === 'ok').length;
      return { id: e.id, nome: e.nome, alertas: Math.max(totalEpis - ok, 0) };
    });

    res.json({ success: true, data: { estoques: lista, totalEpis } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao carregar os estoques.' });
  }
});

// POST /api/epi/estoques — cria um estoque (ex.: "Estoque obra 075")
router.post('/estoques', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const nome = String(req.body?.nome || '').trim();
    if (!nome) return res.status(400).json({ success: false, error: 'Dê um nome para o estoque.' });

    const repetido = await queryRows(
      'SELECT id FROM epi_estoques WHERE empresa_id = ? AND UPPER(TRIM(nome)) = ?',
      [empresa, nome.toUpperCase()]
    );
    if (repetido.length) return res.status(400).json({ success: false, error: 'Já existe um estoque com esse nome.' });

    const id = novoId('epiestq');
    await executeQuery(
      `INSERT INTO epi_estoques (id, empresa_id, nome, created_at, updated_at)
       VALUES (?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
      [id, empresa, nome]
    );
    res.json({ success: true, message: 'Estoque criado.', data: { id, nome } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao criar o estoque.' });
  }
});

// GET /api/epi/estoque?estoque_id=... — EPIs ativos com saldo e mínimo deste estoque
router.get('/estoque', podeVer, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const estoqueId = await estoqueValido(empresa, String(req.query.estoque_id || ''));
    if (!estoqueId) return res.status(404).json({ success: false, error: 'Estoque não encontrado.' });

    const [catalogo, estoque] = await Promise.all([
      queryRows("SELECT id, descricao, ca, categoria FROM epi_catalogo WHERE empresa_id = ? AND status = 'ativo' ORDER BY descricao", [empresa]),
      queryRows('SELECT epi_id, saldo, minimo FROM epi_estoque WHERE empresa_id = ? AND estoque_id = ?', [empresa, estoqueId]),
    ]);

    const porEpi: Record<string, { saldo: number; minimo: number }> = {};
    (estoque as any[]).forEach(e => { porEpi[e.epi_id] = { saldo: Number(e.saldo) || 0, minimo: Number(e.minimo) || 0 }; });

    const itens = (catalogo as any[]).map(c => {
      const s = porEpi[c.id] || { saldo: 0, minimo: 0 };
      return { id: c.id, descricao: c.descricao, ca: c.ca || '', categoria: categoriaDoRegistro(c), saldo: s.saldo, minimo: s.minimo, situacao: situacaoEstoque(s.saldo, s.minimo) };
    });
    const alertas = itens.filter(i => i.situacao !== 'ok').length;

    res.json({ success: true, data: { itens, alertas } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao carregar o estoque de EPI.' });
  }
});

// PUT /api/epi/estoque/:epiId/minimo — define o mínimo do item neste estoque
router.put('/estoque/:epiId/minimo', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const epiId = String(req.params.epiId);
    const estoqueId = await estoqueValido(empresa, String(req.body?.estoque_id || ''));
    if (!estoqueId) return res.status(404).json({ success: false, error: 'Estoque não encontrado.' });

    const minimo = Math.floor(Number(req.body?.minimo));
    if (!Number.isFinite(minimo) || minimo < 0) {
      return res.status(400).json({ success: false, error: 'O mínimo precisa ser um número igual ou maior que zero.' });
    }

    const epi = await queryRows('SELECT id FROM epi_catalogo WHERE id = ? AND empresa_id = ?', [epiId, empresa]);
    if (!epi.length) return res.status(404).json({ success: false, error: 'EPI não encontrado no catálogo.' });

    const existente = await queryRows(
      'SELECT id FROM epi_estoque WHERE empresa_id = ? AND estoque_id = ? AND epi_id = ?',
      [empresa, estoqueId, epiId]
    );
    if (existente.length) {
      await executeQuery(
        'UPDATE epi_estoque SET minimo = ?, updated_at = CURRENT_TIMESTAMP WHERE empresa_id = ? AND estoque_id = ? AND epi_id = ?',
        [minimo, empresa, estoqueId, epiId]
      );
    } else {
      await executeQuery(
        `INSERT INTO epi_estoque (id, empresa_id, estoque_id, epi_id, saldo, minimo, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [novoId('epiest'), empresa, estoqueId, epiId, minimo]
      );
    }

    res.json({ success: true, message: 'Estoque mínimo salvo.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao salvar o mínimo.' });
  }
});

// POST /api/epi/movimentos — lança entrada ou saída num estoque
router.post('/movimentos', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const estoqueId = await estoqueValido(empresa, String(req.body?.estoque_id || ''));
    if (!estoqueId) return res.status(404).json({ success: false, error: 'Estoque não encontrado.' });

    const epiId = String(req.body?.epi_id || '').trim();
    const tipo = String(req.body?.tipo || '').trim();
    const quantidade = Math.floor(Number(req.body?.quantidade));
    const data = String(req.body?.data || '').trim();
    const colaborador = String(req.body?.colaborador_nome || '').trim();
    const observacao = String(req.body?.observacao || '').trim();

    if (!epiId) return res.status(400).json({ success: false, error: 'Escolha o EPI.' });
    if (tipo !== 'entrada' && tipo !== 'saida') return res.status(400).json({ success: false, error: 'Tipo inválido (entrada ou saída).' });
    if (!Number.isFinite(quantidade) || quantidade <= 0) return res.status(400).json({ success: false, error: 'A quantidade precisa ser maior que zero.' });
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data)) return res.status(400).json({ success: false, error: 'Data inválida (AAAA-MM-DD).' });
    if (tipo === 'saida' && !colaborador) return res.status(400).json({ success: false, error: 'Informe o colaborador que recebeu o EPI.' });

    const epi = await queryRows('SELECT id FROM epi_catalogo WHERE id = ? AND empresa_id = ?', [epiId, empresa]);
    if (!epi.length) return res.status(404).json({ success: false, error: 'EPI não encontrado no catálogo.' });

    const atual = await queryRows(
      'SELECT id, saldo FROM epi_estoque WHERE empresa_id = ? AND estoque_id = ? AND epi_id = ?',
      [empresa, estoqueId, epiId]
    );
    const saldoAtual = atual.length ? Number(atual[0].saldo) || 0 : 0;

    if (tipo === 'saida' && quantidade > saldoAtual) {
      return res.status(400).json({ success: false, error: `Saída maior que o saldo. Saldo atual: ${saldoAtual}.` });
    }

    const novoSaldo = tipo === 'entrada' ? saldoAtual + quantidade : saldoAtual - quantidade;

    await executeQuery(
      `INSERT INTO epi_movimentos (id, empresa_id, estoque_id, epi_id, tipo, quantidade, data, colaborador_nome, observacao, lancado_por, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)`,
      [novoId('epimov'), empresa, estoqueId, epiId, tipo, quantidade, data, colaborador, observacao, req.user?.nome || '']
    );

    if (atual.length) {
      await executeQuery(
        'UPDATE epi_estoque SET saldo = ?, updated_at = CURRENT_TIMESTAMP WHERE empresa_id = ? AND estoque_id = ? AND epi_id = ?',
        [novoSaldo, empresa, estoqueId, epiId]
      );
    } else {
      await executeQuery(
        `INSERT INTO epi_estoque (id, empresa_id, estoque_id, epi_id, saldo, minimo, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 0, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)`,
        [novoId('epiest'), empresa, estoqueId, epiId, novoSaldo]
      );
    }

    res.json({ success: true, message: tipo === 'entrada' ? 'Entrada lançada.' : 'Saída lançada.', data: { saldo: novoSaldo } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao lançar a movimentação.' });
  }
});

// GET /api/epi/movimentos?estoque_id=...&epi_id=... — histórico do estoque (mais recentes primeiro)
router.get('/movimentos', podeVer, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const estoqueId = await estoqueValido(empresa, String(req.query.estoque_id || ''));
    if (!estoqueId) return res.status(404).json({ success: false, error: 'Estoque não encontrado.' });

    const epiId = String(req.query.epi_id || '').trim();
    const filtroEpi = epiId ? 'AND m.epi_id = ?' : '';
    const params: any[] = epiId ? [empresa, estoqueId, epiId] : [empresa, estoqueId];
    const linhas = await queryRows(
      `SELECT m.id, m.epi_id, c.descricao AS epi_descricao, m.tipo, m.quantidade, m.data,
              m.colaborador_nome, m.observacao, m.lancado_por
         FROM epi_movimentos m
         LEFT JOIN epi_catalogo c ON c.id = m.epi_id
        WHERE m.empresa_id = ? AND m.estoque_id = ? ${filtroEpi}
        ORDER BY m.data DESC, m.created_at DESC
        LIMIT 300`,
      params
    );
    res.json({ success: true, data: linhas });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao carregar o histórico.' });
  }
});

// PUT /api/epi/catalogo/:id — edita o nome e o CA de um EPI do catálogo
router.put('/catalogo/:id', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const id = String(req.params.id);
    const descricao = String(req.body?.descricao || '').trim();
    const ca = String(req.body?.ca || '').trim();
    if (!descricao) return res.status(400).json({ success: false, error: 'Informe o nome do EPI.' });

    const atual = await queryRows('SELECT id, categoria FROM epi_catalogo WHERE id = ? AND empresa_id = ?', [id, empresa]);
    if (!atual.length) return res.status(404).json({ success: false, error: 'EPI não encontrado no catálogo.' });
    // Categoria nova só se for uma das cinco; sem ela, mantém a que já está
    const categoria = categoriaValida(req.body?.categoria) || categoriaDoRegistro(atual[0]);

    const repetido = await queryRows(
      `SELECT id FROM epi_catalogo
        WHERE empresa_id = ? AND id <> ? AND UPPER(TRIM(descricao)) = ? AND UPPER(TRIM(COALESCE(ca,''))) = ?`,
      [empresa, id, descricao.toUpperCase(), ca.toUpperCase()]
    );
    if (repetido.length) {
      return res.status(400).json({ success: false, error: 'Já existe outro EPI com esse mesmo nome e CA.' });
    }

    await executeQuery(
      'UPDATE epi_catalogo SET descricao = ?, ca = ?, categoria = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND empresa_id = ?',
      [descricao, ca, categoria, id, empresa]
    );
    res.json({ success: true, message: 'EPI atualizado.', data: { id, descricao, ca, categoria } });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao atualizar o EPI.' });
  }
});

// GET /api/epi/catalogo — EPIs geral (ativos), com a categoria de cada um
router.get('/catalogo', podeVer, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const linhas = await queryRows(
      "SELECT id, descricao, ca, categoria FROM epi_catalogo WHERE empresa_id = ? AND status = 'ativo' ORDER BY descricao",
      [empresa]
    );
    const itens = (linhas as any[]).map(l => ({
      id: l.id,
      descricao: l.descricao,
      ca: l.ca || '',
      categoria: categoriaDoRegistro(l),
    }));
    res.json({ success: true, data: itens });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao carregar os EPIs.' });
  }
});

// DELETE /api/epi/catalogo/:id — exclui o EPI da lista (fica guardado, sem apagar o histórico)
router.delete('/catalogo/:id', podeEditar, async (req: Request, res: Response) => {
  try {
    const empresa = empresaDoPedido(req);
    const id = String(req.params.id);
    const atual = await queryRows('SELECT id FROM epi_catalogo WHERE id = ? AND empresa_id = ?', [id, empresa]);
    if (!atual.length) return res.status(404).json({ success: false, error: 'EPI não encontrado.' });
    await executeQuery(
      "UPDATE epi_catalogo SET status = 'inativo', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND empresa_id = ?",
      [id, empresa]
    );
    res.json({ success: true, message: 'EPI excluído da lista.' });
  } catch (err: any) {
    res.status(500).json({ success: false, error: err.message || 'Erro ao excluir o EPI.' });
  }
});

export default router;
