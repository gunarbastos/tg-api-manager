# Referência de scripts do TGAM · pt-BR

[English](scripting-en-US.md) · [日本語](scripting-ja-JP.md) · [Roteiro de testes](scripting-qa.md) · [Decisões de projeto](scripting-decisions.md)

## Primeiro envio

Abra uma requisição POST para um serviço de testes sob seu controle que devolva o corpo JSON e um ID. Escolha o modo JSON e adicione este script em **Scripts → Pre-request**.

```js
const req = tgam.request;
req.headers.set("X-Debug", "yes");
req.body.setJson({ name: "Book", trace: tgam.run.trace });
console.log(req.method, req.url);
```

Adicione este script em Post-response. Envie com Ctrl/Cmd+Enter e confira Results. Adapte os campos ao seu serviço.

```js
if (tgam.error) {
  console.warn(tgam.error.type, tgam.error.message);
  return;
}
const data = tgam.response.json();
tgam.test("Livro criado", () => {
  tgam.expect(tgam.response.status).toBe(200);
  tgam.expect(JSON.parse(data.body).name).toBe("Book");
});
tgam.session.set("productId", data.id);
```

## Execução

As duas fases seguem a ordem **espaço de trabalho → coleção → pastas da mais externa à mais interna → requisição**. O envio usa o rascunho atual da requisição. Salve antes as alterações nos níveis superiores. Expanda uma origem para ler o código ou clique em **Open**. Desmarque uma origem para ignorá-la naquela fase. Um nível inferior pode reativá-la se **Enabled** estiver marcado na origem. Scripts em branco são ignorados. Na seta ao lado de **Send**, escolha **Send without scripts** para pular as duas fases uma vez. A substituição de variáveis da sessão continua valendo. Abrir, salvar ou recuperar um rascunho nunca executa o código.

Cada script é uma função JavaScript síncrona em modo estrito com `tgam` e `console`. Um `return` no nível principal encerra aquele script. As declarações são locais. Um único interpretador temporário atende às duas fases de um envio. Use `tgam.run` para passar valores, funções ou objetos entre scripts. Sem acesso direto à rede, pacotes, navegador, Node, Tauri, arquivos, processos ou variáveis do sistema operacional. Não há temporizadores nem espera assíncrona. Retornar uma promessa ou deixar tarefas pendentes pode interromper a fase.

`tgam.execution` é somente leitura. `id` identifica o envio. `phase` vale `"pre-request"` ou `"post-response"`. `location` vale `"server"` no navegador e `"desktop"` no Tauri. `workspace`, `collection`, `request` e `environment` informam os nomes. Os identificadores são `workspaceId`, `collectionId`, `requestId` e `environmentId`. Uma seleção ausente e o ID de uma requisição ainda não salva valem null. `folders` e `folderIds` são listas da pasta mais externa à mais interna.

## Requisição

`tgam.request` começa com as configurações herdadas e os modelos de texto. Somente a fase prévia permite mudanças, válidas apenas para o envio atual. Em seguida o TGAM resolve as variáveis e prepara a autenticação. Após o envio, o script vê o modelo resolvido com referências privadas mascaradas. Essa visão não reproduz credenciais geradas, cabeçalhos do transporte nem redirecionamentos.

| Propriedade | Leitura e atribuição                                                                                                                           |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `method`    | GET, QUERY, POST, PUT, PATCH, DELETE, HEAD ou OPTIONS. O valor é convertido para maiúsculas.                                                   |
| `url`       | URL completa com parâmetros e fragmento. A atribuição atualiza a lista ordenada de parâmetros. O fragmento fica fora do envio.                 |
| `base`      | URL sem parâmetros nem fragmento. A atribuição preserva os parâmetros.                                                                         |
| `path`      | Caminho iniciado por `/`, sem parâmetros nem fragmento. Em caso de ambiguidade, defina antes uma base HTTP(S) explícita ou `{{host}}/caminho`. |
| `timeout`   | Segundos inteiros de 1 a 3600 para a operação HTTP.                                                                                            |
| `verifyTLS` | Booleano para o destino atual. O valor false gera um aviso. A verificação da instalação é independente.                                        |

### Cabeçalhos, parâmetros e campos de formulário

Use `tgam.request.headers`, `tgam.request.params` ou `tgam.request.body.form`. Os nomes de cabeçalhos ignoram maiúsculas e minúsculas. Parâmetros e campos distinguem as duas formas. Repetições preservam a ordem. Os métodos de alteração retornam undefined. Editar campos de formulário ativa o modo Form.

| Método                                                                          | Comportamento                                                                                                                                                                              |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `get(name)`, `getAll(name)`, `has(name)`                                        | Primeiro valor ativo ou undefined, lista de valores ativos ou booleano de presença. Só nos parâmetros, null representa `?flag` e `""` representa `?flag=`.                                 |
| `entries()`                                                                     | Cópias de todas as linhas, inclusive inativas, com `index` a partir de zero, `key`, `value`, `enabled`, `description` e metadados opcionais `bare`, `raw` ou `suppress`.                   |
| `set(name, value)`, `append(name, value)`                                       | Substitui todas as ocorrências na posição da primeira ou acrescenta uma linha ativa ao fim. Textos são mantidos. Outros valores JSON viram texto compacto. Apenas parâmetros aceitam null. |
| `delete(name)`, `clear()`                                                       | Remove as ocorrências pelo nome ou todas as linhas, inclusive inativas.                                                                                                                    |
| `enable(name)`, `disable(name)`                                                 | Ativa ou desativa todas as linhas com o nome informado.                                                                                                                                    |
| `setAt(index, value)`, `deleteAt(index)`, `enableAt(index)`, `disableAt(index)` | Altera uma linha. Índices inválidos geram exceção. Consulte as posições novamente após inserir ou remover linhas.                                                                          |

```js
const r = tgam.request;
r.method = "QUERY";
r.params.append("tag", "São Paulo");
r.params.append("tag", "livros");
r.params.set("debug", null);
r.headers.set("Content-Type", "application/json");
r.body.setJson({ limit: 2 });
```

### Corpo

`tgam.request.body.mode` retorna None, JSON, Text, XML, Form, Multipart ou Binary. `raw` devolve o texto, o formulário codificado ou uma string vazia. `json()` interpreta o JSON e devolve um novo valor ou lança uma exceção. Defina **Content-Type explicitamente** para texto e Form, inclusive em QUERY. Os métodos de atribuição retornam undefined e aceitam `{ resolve: false }` como último argumento opcional para enviar chaves literais. Por padrão, `{{nome}}` é substituído uma vez.

- `setJson(value, options?)` serializa um valor JSON. `setText(text, options?)` e `setXml(text, options?)` selecionam o modo correspondente.
- `setRaw(text, options?)` preserva JSON, XML ou Text. Nos demais casos ativa Text. Serve para enviar dados propositalmente inválidos.
- `setForm([[key, value], ...], options?)` substitui o formulário por pares ordenados de strings. `form` aceita os métodos de linha acima.
- `clear()` seleciona None e remove o corpo do envio.

### Autenticação

`tgam.request.auth.mode` e `source` indicam a seleção e sua origem. Os métodos a seguir atuam antes do envio e retornam undefined. `none()` desativa a geração de credenciais. `reset()` restaura a escolha inicial. `bearer(token)`, `basic(user, password)` e `apiKey(name, value, where?)` aceitam strings, inclusive referências como `"{{senha}}"`. Para `where`, use `"header"` (padrão) ou `"query"`. A autenticação gerada substitui linhas correspondentes. Para um teste anônimo, remova também qualquer cabeçalho Authorization explícito.

`oauth(name)` seleciona uma configuração existente pelo nome. Revise as credenciais e obtenha a autorização em Authorization para aquele cliente e ambiente. O provedor usa os valores salvos. O TGAM cuida da renovação e da confirmação de destino após a fase prévia. Confirmar não repete o script. A API de scripts não oferece acesso direto aos tokens nem ao segredo do cliente armazenados pelo TGAM.

## Variáveis

A prioridade é **local → sessão → pessoal → ambiente selecionado → pastas da mais interna à mais externa → coleção → espaço de trabalho**. Linhas compartilhadas inativas são ignoradas. `tgam.resolve(text)` faz uma passagem de substituição. Uma referência ausente ou privada gera exceção. O TGAM ainda pode substituir referências privadas no envio.

| Objeto                                                                 | Métodos e duração                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tgam.variables`                                                       | `get(key)` retorna o valor de maior prioridade ou undefined. `has(key)` inclui referências privadas. `source(key)` informa o tipo de escopo escolhido ou undefined. `entries()` retorna chave, origem, valor e dados da origem compartilhada quando disponíveis. Valores privados aparecem como undefined. `set(key, value)` e `delete(key)` afetam apenas o escopo local.                                                                              |
| `tgam.local`, `tgam.session`                                           | `get(key)` devolve uma cópia ou undefined, `has(key)` um booleano e `entries()` uma lista de pares copiados. `set(key, value)` guarda uma cópia JSON. `delete(key)` indica se a chave existia. Local dura um envio. A sessão fica na memória da aba do espaço de trabalho, separada por ambiente, inclusive sem ambiente. Edite o objeto JSON em **Scripts → Session variables**. Use Clear e Apply para esvaziar.                                      |
| `tgam.workspace`, `tgam.collection`, `tgam.folder`, `tgam.environment` | Escopos compartilhados explícitos têm `name` e `id`. Escopos ausentes valem null. `tgam.folders` começa na pasta mais externa. `folder.parent` é a pasta superior ou null.                                                                                                                                                                                                                                                                              |
| Cada escopo compartilhado                                              | `get(key)` devolve uma string ativa ou undefined. `has(key)` indica presença ativa. `entries()` copia todas as linhas. `set(key, value)` cria ou ativa e substitui o valor, convertendo dados não textuais em JSON. `getJson(key)` interpreta a string ou lança uma exceção. `setJson(key, value)` sempre serializa. `enable(key)` e `disable(key)` exigem uma linha existente. `delete(key)` remove a linha se existir. Alterações retornam undefined. |

```js
console.log(tgam.collection?.get("region"), tgam.environment?.get("region"));
tgam.local.set("page", 2);
tgam.request.params.set("page", "{{page}}");
```

Use nomes de até 256 caracteres, sem espaços nas extremidades e não vazios. Limite de 500 linhas por escopo e 65.536 caracteres por valor. JSON exclui undefined, ciclos, funções e números não finitos. Uma resposta pode conter dados sensíveis. Grave em escopos compartilhados apenas o que todos no espaço de trabalho podem ver.

Alterações da sessão e dos escopos compartilhados aguardam o fim das duas fases. Um erro HTTP, uma falha de transporte tratada ou um teste nomeado reprovado ainda permitem gravar. Cancelar antes da gravação, falhar na preparação ou deixar escapar uma exceção descarta as alterações pendentes. Mudanças simultâneas em chaves distintas são combinadas. Gravações incompatíveis na mesma chave rejeitam o lote. Uma alteração no espaço de trabalho antes da preparação pode exigir novo envio. Se a conexão cair durante a gravação, atualize antes de tentar de novo. Não é possível desfazer no destino uma operação já recebida.

## Resposta e erros

`tgam.response` vale null antes da operação HTTP ou em falhas de transporte. A resposta somente leitura inclui `status` (número), `statusText`, `ok` (200–299), `url` (URL final), `elapsed` (milissegundos HTTP), `bytes` (tamanho original do corpo), `body` (texto) e `headers` (métodos de linha com escrita bloqueada). `json()` interpreta o corpo ou lança uma exceção. `clone()` cria uma resposta independente e editável. Mudar cabeçalhos, corpo ou status da cópia preserva o original. Tamanho e duração ainda descrevem a transferência original.

```js
if (tgam.response) {
  const draft = tgam.response.clone();
  const value = draft.json();
  value.name = "Revisado";
  draft.body = JSON.stringify(value);
  tgam.session.set("nextBody", draft.body);
}
```

Na próxima fase prévia use `tgam.request.body.setRaw(tgam.session.get("nextBody"), { resolve: false })`. HTTP 4xx e 5xx são respostas normais. Em falhas de transporte consulte `tgam.error.type`, `code`, `message` e `elapsed`. As categorias incluem timeout, tls, dns, redirect, limit, policy e connection. Os códigos são categorias em maiúsculas ou CONNECTION_REFUSED quando identificado. Nos outros casos `tgam.error` vale null. Falhas de preparação, autorização e cancelamento impedem a fase posterior.

## Resultado da requisição e nova tentativa

O script recebe a prévia original do destino como texto UTF-8 e todos os cabeçalhos de resposta, incluindo Authorization e cada Set-Cookie. O mascaramento da interface é independente. O script não tem acesso direto aos cofres de credenciais. Em um login com JWT descartável, selecione um ambiente e use `tgam.environment.set("labJwt", tgam.response.json().token)` para reutilizar o valor completo em `{{labJwt}}`. Alterações de ambiente são compartilhadas. Para uso privado na aba atual, prefira `tgam.session.set("labJwt", token)`.

| API                                                        | Comportamento após a resposta                                                                                                                                                                                                    |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tgam.request.outcome`                                     | Somente leitura. Começa como `"success"` para HTTP 200–299 ou `"failure"` nos outros códigos e em falhas de transporte. Antes da transferência vale undefined.                                                                   |
| `tgam.request.pass(reason?)`, `tgam.request.fail(reason?)` | Define o resultado da requisição e uma justificativa textual opcional exibida em Results. Retorna undefined. O código HTTP, `tgam.response.ok`, os testes nomeados e as regras de gravação de variáveis continuam independentes. |
| `tgam.request.retry(reason?)`                              | Agenda explicitamente mais uma transferência após os scripts da resposta atual. Retorna true quando agendada. Uma segunda repetição retorna false e registra um aviso. Nenhuma resposta dispara uma repetição por conta própria. |
| `tgam.execution.attempt`                                   | Um na primeira tentativa e dois durante a resposta da segunda tentativa.                                                                                                                                                         |

A última instrução aceita prevalece. Uma chamada posterior de pass ou fail cancela a repetição agendada. Use `return` para encerrar o script atual. Uma exceção não tratada interrompe a sequência. A nova tentativa reutiliza o modelo inicial, resolve as referências com os valores pendentes, repete as verificações de autorização e executa os scripts de resposta com um novo resultado. A fase prévia roda uma única vez. O interpretador, `tgam.run` e as mudanças de variáveis continuam disponíveis nas duas tentativas. Só as alterações finais são gravadas. O relatório mantém o primeiro código, motivo, duração e eventos. Os tempos de HTTP e da fase posterior são cumulativos. O painel mostra a resposta mais recente. Cada execução da fase posterior tem prazo próprio. Repetir uma operação de escrita pode duplicar seus efeitos.

```js
if (tgam.response?.status === 401) {
  const { message, token } = tgam.response.json();
  if (message === "token expired" && token && tgam.execution.attempt === 1) {
    tgam.local.set("loginToken", token);
    return tgam.request.retry("Usar o novo token");
  }
  tgam.request.fail(message);
}
```

O exemplo pressupõe um token bearer com a referência `{{loginToken}}` e um destino que devolve um novo token. Veja o [exercício local de HTTP 401](scripting-qa.md#two-different-401-responses). O script não busca outro token por conta própria.

## Testes, saída e limites

Use `tgam.test.pass(name, message?)` ou `tgam.test.fail(name, message?)` para registrar um resultado diretamente. O nome e a mensagem são strings. A mensagem é opcional. Dentro da função de um teste, use `pass(message?)` e `fail(message?)` no argumento recebido para marcar **esse mesmo teste**. Esses métodos retornam undefined e não interrompem o script. Use `return` para sair da função mais cedo. Uma falha prevalece sobre uma aprovação. Uma exceção não tratada dentro da função também reprova o teste. Uma reprovação permite executar os próximos testes e gravar as variáveis pendentes.

```js
tgam.test("Rejeição esperada", (resultado) => {
  if (tgam.response?.status === 422)
    return resultado.pass("Rejeitado como esperado");
  resultado.fail("Esperava HTTP 422");
});
```

`tgam.test(name, fn)` executa uma função síncrona e registra aprovação ou falha sem interromper o próximo teste. `tgam.assert(condition, message?)` lança uma exceção se a condição for falsa em contexto booleano. `tgam.expect(value)` oferece as verificações abaixo. Elas lançam uma exceção em caso de falha e retornam undefined em caso de sucesso.

- `toDeepEqual(expected)` e `notToDeepEqual(expected)` comparam valores JSON sem considerar a ordem das chaves de objetos. A ordem dos elementos de listas importa.
- `toHaveProperty(key)` inclui propriedades herdadas. `toBeOneOf(array)` verifica se o valor está na lista.
- `toBe(expected)` usa Object.is. `toEqual(expected)` compara o texto JSON incluindo a ordem das chaves.
- `toBeGreaterThan(number)` e `toBeLessThan(number)` comparam valores numéricos.
- `toContain(value)` verifica se uma lista contém o valor ou se um texto contém o trecho. `toBeDefined()` rejeita undefined. `toBeTruthy()` verifica a conversão para verdadeiro.

`tgam.uuid()` retorna um novo UUID v4 da reserva de 32 por envio. `tgam.formatDate("DD/MM/YYYY HH:mm:ss")` usa o deslocamento do fuso horário do cliente no momento do envio. Aceita `YYYY`, `MM`, `DD`, `HH`, `mm` e `ss` separados por pontuação ou espaços.

`console.log(...values)`, `info`, `debug`, `warn` e `error` escrevem em Results. Registrar um erro não lança exceção. O relatório mostra origem, fase, duração e linha quando disponível. O tempo por origem mede o trabalho no interpretador. Os tempos de fase e total incluem a comunicação com o cliente. Uma exceção não tratada interrompe os scripts seguintes. Antes do envio impede a operação HTTP. Depois, mantém a resposta. Encerrar o processo pode perder registros pendentes.

**Settings → General → Script timeout per phase** começa em 5 segundos (1–60). Cada fase tem prazo próprio, independente da operação HTTP e da espera por OAuth. **Cancel** interrompe a etapa ativa. Os limites de memória do Wasm (64 MiB), memória do JavaScript (54 MiB), pilha e instruções podem parar a execução antes disso. A saída de diagnóstico é limitada. Entradas grandes, expansão de variáveis e cópias podem esgotar a memória.

O envio executa scripts sem confirmação adicional de confiança, inclusive após edições de colegas. Revise os scripts compartilhados e destinos antes de usar credenciais reais. Um script pode redirecionar uma requisição autenticada ou compartilhar dados da resposta. A interface e o histórico podem mascarar credenciais conhecidas. Scripts recebem a prévia original do destino, inclusive segredos devolvidos pelo servidor. Registrar ou salvar uma credencial recebida pode expô-la. Evite segredos em código e registros. Histórico e rascunhos podem conter código e o histórico pode guardar respostas. Relatórios, variáveis da sessão e funções em memória não são restaurados.

## Multipart e dados binários

Use `tgam.request.body.multipart.rows()` para obter cópias na ordem de
envio. Uma parte de arquivo informa `file.available` e `file.size` em
bytes no início do envio. Um arquivo vazio pode estar disponível mesmo
com tamanho zero. O script não tem acesso ao seletor, caminho, nome do
arquivo local, identificador de acesso, conteúdo ou download. Um nome
personalizado para envio é texto compartilhado.

Na fase prévia, use `addText(key, value)`, `move(from, to)`,
`remove(index)` para partes de texto ou `update(index, patch)` no objeto
multipart. Os índices começam em zero. A alteração aceita key, enabled,
value para texto, headers como lista de campos, filename e contentType.
Use null para omitir o nome ou o tipo. Desative uma parte de arquivo
para ignorá-la. Scripts não podem selecionar nem incluir arquivos locais.

```js
const partes = tgam.request.body.multipart;
partes.addText("tag", "revisão");
partes.update(0, { value: "revisado" });
```

No modo Binary, `tgam.request.body.file` contém os metadados ou null.
Leia o hexadecimal com `tgam.request.body.hex` ou use `setHex("00 ff")`
no corpo para substituir os bytes. Espaços são ignorados e variáveis
não são expandidas. O campo raw não lê dados binários nem multipart.

Após a resposta, `tgam.response.hex(offset = 0, length = 32)` devolve
hexadecimal em minúsculas para um intervalo de bytes nos primeiros
2 MiB. Um intervalo além da prévia gera uma exceção. `truncated` indica
prévia parcial. `incomplete` indica transferência incompleta. `json()`
gera uma exceção se a prévia estiver truncada. Erros HTTP chegam à fase
posterior. O destino pode devolver conteúdo do arquivo e credenciais.
Evite registrar ou compartilhar esses dados. Uma nova tentativa reutiliza
o arquivo e para se não for possível repetir o envio com segurança.

```js
const r = tgam.response;
if (r && r.bytes >= 4) {
  tgam.test("Assinatura ZIP", () => tgam.expect(r.hex(0, 4)).toBe("504b0304"));
}
```

## Editor e comentários em JSON

Em Scripts, use Ctrl+Espaço para ver sugestões locais e passe o mouse sobre os nomes da API do TGAM para consultar as assinaturas. A ajuda segue o idioma da referência de scripts em Configurações → Geral → Idioma. A fase atual, os scripts herdados e as linhas desativadas afetam as sugestões. O diagnóstico nunca executa o código. Quando houver indicação de linha, use o atalho do relatório para abrir o código. A linha corresponde à versão executada.

Com **Strip JSON comments before sending** ativado, o TGAM remove os comentários `//` e `/* … */` da cópia usada na execução antes dos scripts de pré-requisição e da substituição de variáveis. `tgam.request.body.raw` recebe essa cópia. URLs e marcadores de comentário dentro de strings permanecem intactos. O editor, a definição salva e o histórico mantêm o modelo original. Um script pode usar `setRaw` para enviar texto inválido de propósito. O TGAM não remove comentários novamente depois que o script altera o corpo. Desative a opção para testar comentários literais. Essas regras também se aplicam ao método QUERY.
