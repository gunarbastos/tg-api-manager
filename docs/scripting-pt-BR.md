# Referência de scripts do TGAM · pt-BR

[English](scripting-en-US.md) · [日本語](scripting-ja-JP.md) · [Roteiro de testes](scripting-qa.md) · [Decisões de projeto](scripting-decisions.md)

Para Postman ou Requestly, selecione a tradução de scripts nas opções de exportação para converter o código salvo. Ajuste a cópia de saída na revisão de scripts. Consulte a [matriz de tradução e os exemplos](script-conversion.md).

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

Cada script usa o modo estrito com `tgam` e `console`. Um `return` no nível principal encerra o corpo do script. As declarações são locais. Um único interpretador atende às duas fases do envio. Use `tgam.run` para compartilhar dados e funções. O TGAM aguarda as promessas retornadas, os testes assíncronos e os temporizadores antes de iniciar o próximo script. Rejeições sem tratamento interrompem a fase. Não há acesso direto à rede, pacotes, navegador, Node, Tauri, arquivos, processos ou variáveis do sistema operacional.

`tgam.execution` é somente leitura. `id` identifica o envio. `phase` vale `"pre-request"`, `"pre-transmission"` (SOAP) ou `"post-response"`. `location` vale `"server"` no modo Servidor e `"desktop"` no Desktop ou no Conector Local. `workspace`, `collection`, `request` e `environment` informam os nomes. Os identificadores são `workspaceId`, `collectionId`, `requestId` e `environmentId`. Uma seleção ausente e o ID de uma requisição ainda não salva valem null. `folders` e `folderIds` são listas da pasta mais externa à mais interna.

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

`tgam.request.body.mode` retorna None, JSON, GraphQL, Text, XML, Form, Multipart ou Binary. `raw` devolve o texto, o formulário codificado ou uma string vazia. `json()` interpreta o JSON e devolve um novo valor ou lança uma exceção. Defina **Content-Type explicitamente** para texto e Form, inclusive em QUERY. Os métodos de atribuição retornam undefined e aceitam `{ resolve: false }` como último argumento opcional para enviar chaves literais. Por padrão, `{{nome}}` é substituído uma vez.

- `setJson(value, options?)` serializa um valor JSON. `setText(text, options?)` e `setXml(text, options?)` selecionam o modo correspondente.
- `setRaw(text, options?)` preserva JSON, XML ou Text. Nos demais casos ativa Text. Serve para enviar dados propositalmente inválidos.
- `setForm([[key, value], ...], options?)` substitui o formulário por pares ordenados de strings. `form` aceita os métodos de linha acima.
- `clear()` seleciona None e remove o corpo do envio.

### Autenticação

`tgam.request.auth.mode` e `source` indicam a seleção e sua origem. Os métodos a seguir atuam antes do envio e retornam undefined. `none()` desativa a geração de credenciais. `reset()` restaura a escolha inicial. `bearer(token)`, `basic(user, password)` e `apiKey(name, value, where?)` aceitam strings, inclusive referências como `"{{senha}}"`. Para `where`, use `"header"` (padrão) ou `"query"`. A autenticação gerada substitui linhas correspondentes. Para um teste anônimo, remova também qualquer cabeçalho Authorization explícito.

`oauth(name)` seleciona uma configuração existente pelo nome. Revise as credenciais e obtenha a autorização em Authorization para aquele cliente e ambiente. O provedor usa os valores salvos. O TGAM cuida da renovação e da confirmação de destino após a fase prévia. Confirmar não repete o script. A API de scripts não oferece acesso direto aos tokens nem ao segredo do cliente armazenados pelo TGAM.

## Variáveis

A prioridade é **local → sessão → pessoal → ambiente selecionado → requisição → pastas da mais interna à mais externa → coleção → espaço de trabalho**. Linhas compartilhadas inativas são ignoradas. `tgam.resolve(text)` faz uma passagem de substituição. Uma referência ausente ou privada gera exceção. O TGAM ainda pode substituir referências privadas no envio.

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

`tgam.test(name, fn)` executa uma função síncrona ou assíncrona e registra aprovação ou falha sem interromper o próximo teste. `tgam.assert(condition, message?)` lança uma exceção se a condição for falsa em contexto booleano. `tgam.expect(value)` oferece as verificações abaixo. Elas lançam uma exceção em caso de falha e retornam undefined em caso de sucesso.

- `toDeepEqual(expected)` e `notToDeepEqual(expected)` comparam valores JSON sem considerar a ordem das chaves de objetos. A ordem dos elementos de listas importa.
- `toHaveProperty(key)` inclui propriedades herdadas. `toBeOneOf(array)` verifica se o valor está na lista.
- `toBe(expected)` usa Object.is. `toEqual(expected)` compara o texto JSON incluindo a ordem das chaves.
- `toBeGreaterThan(number)` e `toBeLessThan(number)` comparam valores numéricos.
- `toContain(value)` verifica se uma lista contém o valor ou se um texto contém o trecho. `toBeDefined()` rejeita undefined. `toBeTruthy()` verifica a conversão para verdadeiro.

`tgam.formatDate("DD/MM/YYYY HH:mm:ss")` usa o deslocamento do fuso horário do cliente no momento do envio. Aceita `YYYY`, `MM`, `DD`, `HH`, `mm` e `ss` separados por pontuação ou espaços.

`console.log(...values)`, `info`, `debug`, `warn` e `error` escrevem em Results. Registrar um erro não lança exceção. O relatório mostra origem, fase, duração e linha quando disponível. O tempo por origem mede o trabalho no interpretador. Os tempos de fase e total incluem a comunicação com o cliente. Uma exceção não tratada interrompe os scripts seguintes. Antes do envio impede a operação HTTP. Depois, mantém a resposta. Encerrar o processo pode perder registros pendentes.

**Settings → General → Script timeout per phase** começa em 5 segundos (1–3600). Cada fase tem prazo próprio, independente da operação HTTP e da espera por OAuth. **Cancel** interrompe a etapa ativa. Os limites de memória do Wasm (64 MiB), memória do JavaScript (8–54 MiB), pilha e instruções podem parar a execução antes disso. A saída de diagnóstico é limitada. Entradas grandes, expansão de variáveis e cópias podem esgotar a memória.

O envio executa scripts sem confirmação adicional de confiança, inclusive após edições de colegas. Revise os scripts compartilhados e destinos antes de usar credenciais reais. Um script pode redirecionar uma requisição autenticada ou compartilhar dados da resposta. A interface e o histórico podem mascarar credenciais conhecidas. Scripts recebem a prévia original do destino, inclusive segredos devolvidos pelo servidor. Registrar ou salvar uma credencial recebida pode expô-la. Evite segredos em código e registros. Histórico e rascunhos podem conter código e o histórico pode guardar respostas. Relatórios, variáveis da sessão e funções em memória não são restaurados.

## Multipart e dados binários

Use `tgam.request.body.multipart.rows()` para obter cópias na ordem de envio. Partes de arquivo informam `file.available` e `file.size` em bytes no início do envio. Selecione arquivos locais no Desktop ou Conector Local. Por padrão, só o envio é permitido. Ative **Permitir acesso por scripts** para ler `name`, `mime`, `modified` (nanossegundos desde a época Unix), `bytes(offset?, length?)` ou `text(offset?, length?)` em UTF-8. A posição e o tamanho são em bytes. O monitoramento do fluxo de envio exige acesso a todos os anexos selecionados. Scripts não podem abrir caminhos nem alterar o arquivo original.

Antes de enviar, chame `addText(key, value)`, `addFile(key, name, value)`, `replace(index, value, name?)`, `move(from, to)`, `duplicate(index)`, `remove(index)` ou `update(index, patch)` no objeto multipart. Os dados de arquivo aceitam texto ou `Uint8Array` em qualquer local de execução. Os índices começam em zero. Altere chave, ativação, texto, cabeçalhos, nome ou tipo de conteúdo. Use null para omitir o nome ou tipo. Duplicar um arquivo selecionado reutiliza o vínculo sem ler os bytes no script.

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

## Execução e controle

`tgam.execution.source` fornece `kind`, `id`, `name` e `path` da origem em execução. `tgam.execution.testCount` conta os testes iniciados a cada execução dessa origem, inclusive resultados diretos e testes ignorados. `tgam.test.skip(name, reason?)` registra um teste ignorado. A rejeição de um teste assíncrono afeta apenas aquele teste.

Use `await tgam.sleep(ms)`, `setTimeout`, `setInterval` e `setImmediate`. Cancele com `clearTimeout`, `clearInterval` ou `clearImmediate`. A espera conta para o limite da fase. Encerre os intervalos para concluir o script. Uma promessa retornada que continua pendente sem trabalho agendado interrompe a fase.

`tgam.request.skip(reason?)` interrompe toda a cadeia antes do envio, sem executar HTTP ou os scripts de resposta. O TGAM aplica as alterações de variáveis já preparadas. Usar `tgam.request.skip(reason?, { rollback: true })` descarta as alterações.

## Edição e inspeção

- `tgam.request.description` contém a descrição em Markdown. Consulte ou altere `protocol` (sem dois-pontos), `hostname`, `port` (texto) e `fragment` (sem #). Para editar componentes de `{{host}}`, informe uma base explícita. Use texto vazio para remover a porta ou o fragmento.
- `segments` mantém segmentos vazios e a codificação original. Use `setSegment(index, value)` ou `pathParams.set("id", value)` para `/users/{id}`. Ambos aceitam `{ encode: false }`. `pathParams` oferece também `get`, `has`, `entries` e `unset`.
- Cabeçalhos, parâmetros de consulta e formulários aceitam `insert(index, name, value)`, `move(from, to)` e `renameAt(index, name)`. Os índices começam em zero e incluem linhas desativadas.
- `tgam.request.cookies` oferece `entries()`, `get(name, occurrence?)`, `set(name, value, occurrence?)`, `append(name, value)` e `delete(name, occurrence?)`. As ocorrências começam em zero nos cabeçalhos ativos. `tgam.response.cookies()` preserva cada linha Set-Cookie com `raw` e `attributes`. Essas operações valem só para o envio atual.
- `tgam.response.id` combina o ID do envio, a tentativa e a posição do redirecionamento a partir de zero. `responses` lista as respostas da tentativa. O relatório e o histórico preservam os IDs das tentativas. `statusInfo()` separa a frase recebida (`received`) do nome padrão, descrição e categoria (`category`).
- `media()` separa o tipo declarado (`mime`, `charset`, `suffix`, `params`) do formato detectado (`format`). `disposition()` inclui `raw`, `type`, `params`, `filename`, `extended`, `decoded` e a sugestão de download `suggested`. `jsonp()` exige uma prévia completa e retorna `{ callback, data }` sem executar código.

## Variáveis e dados

Passe uma lista ordenada de nomes ou IDs de escopos a `tgam.variables.entries` ou como segundo argumento de `tgam.variables.get`, `has` e `source`. `tgam.resolve(value, { scopes, preserveUnresolved: true })` substitui textos uma vez em uma cópia JSON e mantém chaves e referências privadas ou ausentes. `tgam.variables.history()` mostra as alterações em ordem e `changes()` mostra o efeito acumulado do envio, inclusive novas tentativas.

Escopos graváveis oferecem `toObject()`, `setMany(object)`, `deleteMany(names)` e `clear()`. A limpeza inclui linhas desativadas. Escopos compartilhados também oferecem `enableMany(names)` e `disableMany(names)`.

```js
const { query, get, merge, groupBy } = tgam.data;
const rows = query(tgam.response.json(), "$.orders[?@.total >= 10]");
const byRegion = groupBy(rows, "shipping.region");
const first = get(byRegion, ["BR", 0], {});
tgam.run.order = merge(first, { reviewed: true });
```

`tgam.data.query(value, "$.orders[?@.total >= 10]")` retorna uma lista. A função `query` aceita nomes, índices, curingas, descendentes, uniões, fatias e filtros com comparações, existência, `!`, `&&` e `||`. Sintaxe incompatível gera erro. Em `tgam.data`, `get` usa caminho com pontos ou lista de chaves, `merge` combina objetos recursivamente e substitui listas, e `groupBy` agrupa por caminho ou função.

`tgam.utf8.encode(text)` produz bytes. `decode(bytes)` substitui sequências inválidas e remove o BOM inicial. Use `{ fatal: true, ignoreBOM: true }` para gerar erro e manter o BOM. Para blocos, use `const d = tgam.utf8.decoder(options)`, `d.decode(chunk, { stream: true })` e finalize com `d.decode()`.

`tgam.uuid()` gera v4 sob demanda. Informe 1, 4, 6 ou 7, ou use `tgam.uuid(5, namespace, name)` para v5 ou v3. `tgam.uuid` também oferece `validate`, `version`, `parse` e `stringify`. `tgam.snowflake({ node: 0, epoch: 1288834974657 })` mostra os padrões. Mantenha o resultado como texto decimal. A sequência é comum aos scripts da mesma instância da API ou do Desktop. Use nós distintos (0–1023) entre instâncias com a mesma época. Recuos do relógio e tempos fora do intervalo de 41 bits geram erro.

### Bibliotecas de scripts e comparações

Em um espaço de trabalho, coleção ou pasta, abra **Scripts → Bibliotecas de scripts**. Informe o nome e adicione a biblioteca ou importe um arquivo JS local. Salve o item para compartilhar o código. Nas requisições, consulte as definições herdadas e abra o item de origem. TGAM Native JSON mantém as bibliotecas com a origem. Omitir scripts também omite bibliotecas.

```js
// Library named orders
exports.total = (rows) => rows.reduce((sum, row) => sum + row.amount, 0);
```

```js
// Post-response
const orders = tgam.library("orders");
const rows = tgam.response.json();
tgam.expect(orders.total(rows), "Invoice").toBe(15);
```

A definição mais próxima tem prioridade. Use `tgam.library("orders", "workspace")` ou o ID do item para escolher outra. O código é carregado no primeiro uso de cada envio. Bibliotecas podem usar outras bibliotecas e exportar constantes, classes e funções assíncronas. Ciclos geram erro. A execução usa o mesmo ambiente isolado com `tgam` e `console`.

`toMatchObject(expected)` compara propriedades aninhadas, permitindo chaves adicionais. Listas mantêm a ordem e o tamanho. `toHaveMembers(expected)` ignora a ordem, mas verifica a quantidade de duplicatas. Passe `{ ordered: true }` para considerar a ordem. A falha mostra o caminho, os valores esperado e recebido e a mensagem opcional de `tgam.expect(value, message)`.

**Variáveis seguras.** Em escopos compartilhados, `secure(key)` converte uma variável sem alterar seu estado de ativação. `setSecure(key, value)` cria ou atualiza uma variável segura ativa. Valem as regras de preparação, conflito e reversão. Membros com acesso à variável compartilhada podem ler o valor. Atualizações comuns mantêm o armazenamento seguro.

Antes de enviar, use `tgam.request.headers.set("X-Key", "{{vault:apiKey}}")`. `tgam.resolve("{{vault:apiKey}}")` preserva a referência. Após a resposta, a requisição exibe uma máscara. Para salvar um token autorizado no ambiente compartilhado selecionado, chame `tgam.environment.setSecure("apiKey", tgam.response.json().token)` após a resposta. A chamada é síncrona e segue as regras de conflito e reversão. Os membros podem ler o valor salvo. Revise logs, exemplos e gravações comuns. Scripts interativos ainda podem ler valores compartilhados. Substituições pessoais continuam privadas. Scripts via MCP recebem referências sem valor. O script interativo recebe a resposta independentemente da máscara na tela. Scripts via MCP recebem a resposta protegida. Converta chamadas de Vault externas manualmente.

**Conjuntos de dados.** Em Scripts → Conjuntos de dados, edite uma lista JSON ou importe JSON ou CSV. A primeira linha do CSV define as colunas. Salve o espaço de trabalho, coleção ou pasta. `tgam.dataset(name, scope?)` usa a mesma prioridade das bibliotecas e retorna uma lista editável durante o envio e suas tentativas. As alterações não afetam os dados salvos. A exportação nativa inclui os conjuntos de dados, exceto ao omitir scripts.

`tgam.csv.parse(text, options)` e `tgam.csv.stringify(rows, options)` usam vírgula e aspas duplas por padrão. Defina `headers: false` para listas posicionais. Ajuste `separator` e `quote` para mudar o formato. Os valores permanecem textos, salvo se a leitura receber a função `convert(value, key, index)`. Erros identificam a linha.

**Dados de teste.** Use `tgam.random` ou um gerador reproduzível com `tgam.random.seed(value)`. Chame `name(locale?)`, `address(locale?)` ou `email(locale?)` com en-US, pt-BR ou ja-JP. Use `number(min, max)` para inteiros com limites inclusivos, `timestamp(min, max)` para milissegundos desde a época, `boolean(probability)` e `string(length, alphabet)` para outros dados de teste.

Em `tgam.resolve`, cada ocorrência de `{{$uuid}}`, `{{$snowflake}}`, `{{$name}}`, `{{$address}}`, `{{$email}}`, `{{$number}}`, `{{$timestamp}}`, `{{$boolean}}` ou `{{$string}}` gera um valor independente. Variáveis existentes têm prioridade. Uma lista explícita de escopos desativa a geração. Para reutilizar o mesmo valor no cabeçalho e no corpo, guarde-o com `tgam.local.set` e referencie a chave em ambos.

**Resultados nomeados.** Use `tgam.result.text(name, text)` para texto literal ou `tgam.result.json(name, value)` para uma árvore expansível e JSON bruto. Cada resultado captura os dados naquele momento e mostra origem, fase e tentativa em **Resultados**. Os limites e a duração são os mesmos dos logs. Exibir a resposta original pode revelar credenciais.

`tgam.result.table(name, rows, columns?)` usa as chaves dos objetos ou uma lista ordenada de chaves ou objetos `{ key, label }`. Para linhas em listas, indique uma coluna por valor. Ordene pelo cabeçalho, filtre ou clique em uma célula para copiar o valor. Os dados originais permanecem intactos. Limites de 128 colunas e 50.000 células.

```js
tgam.result.chart("Duration", {
  type: "line",
  labels: ["A", "B", "C"],
  unit: "ms",
  series: [{ name: "Search", values: [20, null, 0] }],
});
```

Use `line`, `bar`, `scatter` (rótulos numéricos) ou `pie` (uma série não negativa e até 100 rótulos). Cada série deve conter um número ou `null` por rótulo. `null` deixa uma lacuna. Até 16 séries e 4096 valores no total.

**Tamanhos HTTP.** Use `tgam.request.size()` ou `tgam.response.size()`. Cada campo `headers`, `body` e `total` tem `bytes` e `accuracy` (`exact`, `estimated` ou `unavailable`). Contagens indisponíveis usam `null`. Os cabeçalhos incluem a linha inicial. Antes do envio, as estimativas usam o modelo visível e podem mudar com substituições, autenticação e codificação multipart. Depois do envio, informe o índice do redirecionamento nesta tentativa, começando em zero. O padrão é a última resposta. O servidor estima os cabeçalhos porque a análise descarta espaços.

A resposta informa o tamanho declarado (`declared`), os bytes recebidos antes da decodificação, `incomplete`, `decoded` e `ratio`. A prévia não limita a contagem. Tamanho decodificado e proporção ficam indisponíveis para respostas codificadas até uma chamada bem-sucedida a `decoded()`.

**HTML.** `tgam.html.parse(source)` analisa um documento e `tgam.html.fragment(source)` um fragmento. Nenhum busca recursos ou executa JavaScript incorporado. Use `find(css)` para a primeira ocorrência e `all(css)` para todas. Os seletores aceitam tags, IDs, classes, atributos, descendentes, filhos diretos e grupos separados por vírgulas. Sintaxe sem suporte gera erro. Leia `tag`, edite `text` ou `html` e use `get(name)`, `set(name, value)` e `delete(name)` nos atributos. Use `remove()` para remover um nó e `serialize()` para obter o HTML. A análise pode corrigir marcação incompleta.

## Requisições adicionais e tratamento de dados

Chame `await tgam.send(target, options)` em qualquer fase. Use um nome salvo único ou um ID. Os scripts ativos são executados salvo com `{ scripts: false }`. Para uma requisição avulsa, passe uma URL HTTP, uma definição como `{ method: "QUERY", url, headers, body }` ou uma cópia editável de `tgam.request.clone()`. Requisições avulsas ignoram scripts. Cada chamada retorna sua resposta. Falha de transporte rejeita a promessa. Confira o status HTTP separadamente.

Use `Promise.all` para chamadas simultâneas. Em Configurações → Geral, ajuste a simultaneidade (1–5) e a memória do script (8–54 MiB). O limite é de cinco níveis de chamadas. O prazo da fase inclui as chamadas. Cancelar interrompe operações pendentes. Repetir ou reverter não desfaz operações no destino. `tgam.execution.parentId` identifica a origem. Passe `{ iteration: { index, count, row } }` numa chamada salva para preencher `tgam.execution.iteration`. As alterações afetam a linha temporária.

**Variáveis pessoais.** Use `tgam.personal.has(key, scope)`, `tgam.personal.set(key, value, scope)` e `tgam.personal.delete(key, scope)`. Informe `"environment"` para o ambiente selecionado ou `"all"` para o valor padrão. As alterações ficam pendentes até a confirmação do envio. Use `{{token}}` na substituição. Não há leitura em texto aberto.

**GraphQL.** No corpo GraphQL, edite a operação, as variáveis e o nome da operação ou o JSON. Use `tgam.request.body.graphql()` e `tgam.request.body.setGraphql(query, variables, operationName)`.

**Transferência.** Registre `tgam.onChunk("download", listener)` ou `tgam.onChunk("upload", listener)` antes do envio. A função recebe `{ direction, bytes, done, error, attempt }`. O TGAM aguarda sua promessa antes de avançar. Retorne false para interromper. Processe os bytes na função e confira o término na última notificação. Operações externas ficam indisponíveis dentro da função. Fluxos OAuth protegidos e arquivos restritos ao envio limitam o acesso aos bytes.

Após o envio, `tgam.response.range(offset, length, format)` lê bytes baixados, inclusive com posições negativas a partir do fim. Percorra `chunks(65536)` para corpos grandes. `read(format)` exige download completo. Escolha `"bytes"`, `"text"`, `"json"`, `"hex"` ou `"base64"`. Se faltar memória, reduza o intervalo. Para uma URI de dados, combine o tipo de mídia com `";base64,"` e o resultado Base64 completo.

**Compressão.** Configure o cabeçalho `Accept-Encoding`. O padrão é identity. Ative a descompressão da prévia em Cabeçalhos ou defina `tgam.request.decompress`. Prévias incompletas, incompatíveis ou grandes demais mantêm os bytes originais. Use `tgam.response.encoding()` para comparar a declaração e a assinatura, `decoded(format)` para dados expandidos e `read(format)` para os bytes originais. `tgam.compress(format, input, options)` e `tgam.decompress(format, input, options)` aceitam texto, bytes ou listas de blocos. Formatos disponíveis incluem `gzip`, `deflate`, `raw`, `br` e `zstd`. Use `level` para compressão e `limit` para bytes de saída, até 10 MiB.

**Datas.** `tgam.date(input, { format, zone, locale, disambiguation, keepLocalTime })` retorna um valor Moment. Use UTC, deslocamento fixo ou fuso IANA. Horários ambíguos ou inexistentes exigem `"earlier"` ou `"later"`. Clone o valor antes dos cálculos para manter o original.

**SOAP.** Verifique falhas de transporte em `tgam.error`. Para uma resposta HTTP, `tgam.xml.soap(tgam.response.body)` retorna `{ version, fault }` ou lança uma exceção se o envelope for inválido. Uma falha contém `code`, `subcodes`, `reason`, `role`, `node` e `detail`. Sem falha, `fault` é `null`. Use `tgam.request.body.setRaw(xml)` para manter o modo SOAP.

Use `tgam.xml.envelope("1.2", xml)` para envolver um elemento e `tgam.xml.soapBody(source[, replacement])` para ler ou substituir o conteúdo do corpo. A pré-transmissão ocorre depois de WS-Security. Alterações com `tgam.request.body.setRaw(xml)` são enviadas sem assinar o XML novamente. Após a resposta, consulte `tgam.response.soapDiagnostics` e `tgam.response.attachments` quando disponíveis. Uma falha SOAP reprova o teste mesmo com HTTP 200. Use `tgam.request.pass("expected fault")` para aceitar a falha.

Use `tgam.xml.validateSoap(source, schemas)` para obter `{ valid, errors }`. Omita a lista de XSD para usar os esquemas da operação. `await tgam.xml.issueToken("Issue token")` envia a requisição WS-Trust indicada sem executar os scripts dela. `tgam.xml.requestedToken(source)` extrai o único token emitido.

**Esquemas e XML.** `tgam.validate(value, schema, { draft, references })` retorna `{ valid, kind, errors }`. Informe `"04"`, `"06"`, `"07"`, `"2019-09"` ou `"2020-12"`. Mapeie URIs para esquemas nas opções. Use `tgam.xml.parse(source)`, `tgam.xml.query(node, xpath, namespaces)` e `tgam.xml.serialize(node)` para XML. Para buscar recursos localmente, use `await tgam.validateAsync(value, schema, options)` ou `await tgam.xml.parseAsync(source, options)` com `external: true`. Associe a URI a um anexo selecionado com permissão de leitura em `files`. Defina `maxResources` e `maxBytes` para limitar a resolução. Em XML, apenas entidades nomeadas aceitam declarações externas. O servidor nunca busca recursos externos por essas funções.

**Local de execução.** O Desktop executa tudo localmente. No navegador, escolha **Conta → Configurações → Espaço de trabalho → Conexões de banco de dados → Local de execução → Conector Local**. Abra a versão instalada do TGAM Desktop uma vez para registrar o protocolo `tgam-connect`. Autorize o site na janela nativa. O pareamento vale para a aba atual e termina ao desconectar ou após 15 minutos de inatividade. Cada envio mantém o mesmo local para scripts, chamadas aninhadas, novas tentativas e HTTP. Uma desconexão nunca repete a operação automaticamente. No modo Servidor, uma chamada de banco de dados lança uma exceção ao ser executada. Anexos locais, proxies e certificados de cliente exigem execução local.

**Perfis de banco de dados.** Em Conexões de banco de dados, selecione o espaço de trabalho, dê um nome ao perfil, escolha o driver, informe as credenciais e teste a conexão. Perfis são privados por padrão. O compartilhamento publica a definição da conexão. Cada membro salva suas credenciais e seleções de arquivo no cofre local. Para cada campo, a substituição pessoal do ambiente selecionado tem precedência sobre a de todos os ambientes e, por último, sobre a definição. Limpe uma substituição para voltar a herdar o valor. Ative leitura e escrita para alterar dados de teste. Use uma conta do banco com as permissões correspondentes. Perfis somente leitura do SQL Server exigem um banco somente leitura. O Oracle exige bibliotecas do Oracle Client na máquina de execução.

Chame `tgam.database.query(name, sql, params?)` com valores escalares posicionais. Use `$1` para PostgreSQL, `@P1` para SQL Server, `:1` para Oracle e `?` para SQLite, MySQL/MariaDB e Firebird. O resultado contém `rows` e `affected`. Cada chamada abre uma nova conexão. Gravações concluídas persistem mesmo se o script falhar depois ou pular o HTTP. Faça uma consulta separada para limpar os dados de teste.

```js
const result = tgam.database.query(
  "Orders",
  "SELECT id FROM orders WHERE id = $1",
  [42],
);
tgam.assert(result.rows.length === 1);
```

**Roteamento.** Crie um perfil de proxy ou certificado em Conexões de banco de dados. Escolha o nome em Autorização ou chame `tgam.request.proxy(name)` ou `tgam.request.certificate(name)` antes de enviar. Passe `null` para limpar a seleção. O modo de proxy do sistema usa as variáveis de ambiente da máquina de execução. Informe domínios separados por vírgula para ignorar o proxy. Usuário e senha aceitam uma referência completa a uma variável como `{{token}}`. Use um par PEM local ou pacote PKCS#12. Sem seleção, o TGAM procura uma correspondência com o host e a porta HTTPS. Consulte `used` e `bypassed` em `tgam.response.routing?.proxy`. A entrada `certificate` contém `subject`, `issuer`, `expires` e a impressão SHA-256 `fingerprint`. Apenas `presented` indica que a implementação TLS informou o envio de um certificado.

### Autenticação e assinatura

Escolha um método em **Autorização** para ver as opções JSON. Use referências de variáveis para segredos. Uma chave literal é salva com o item. As mesmas opções funcionam nos scripts de pré-requisição. Comece com `const auth = tgam.request.auth`.

- `auth.oauth("Billing", { placement: "header", prefix: "Bearer" })` altera este envio. Em qualquer fase, `auth.status()` mostra a configuração e o estado do token. `auth.refresh()` renova uma autorização pessoal compatível independentemente da substituição.
- `auth.jwt({ key: "{{jwtKey}}", claims: { sub: "42" }, expiresIn: 300 })` assina após a substituição. Use `timestamps: false` para datas explícitas. `tgam.jwt({ algorithm: "HS256", key: { personal: "jwtKey" } })` retorna um token. JWT aceita HMAC, RSA, RSA-PSS, ECDSA, EdDSA e `none` explícito.
- `auth.aws(options)` assina a requisição final. Use `placement: "query"` para assinar a URL. `tgam.presign({ url, accessKey, secretKey, region, service, expires: 900 })` retorna a URL sem enviá-la. O endpoint ou um proxy pode registrar as credenciais na URL.
- `auth.oauth1(options)` aceita cabeçalho, consulta e formulário. Para um fluxo de três etapas, solicite credenciais temporárias no editor, abra a URL de autorização e troque o verificador. Copie o token e o segredo emitidos para variáveis pessoais antes de fechar o editor.
- `auth.hawk(options)` aceita `payloadHash: true`. `auth.edgegrid(options)` assina os cabeçalhos selecionados e até `maxBody` bytes do corpo POST.
- `auth.digest(options)` negocia automaticamente. Use `automatic: false` e forneça os campos do desafio para assinar manualmente. `auth.ntlm(options)` usa NTLMv2 por padrão. Escolha `version: 1` para NTLMv1. `current: true` usa SSPI no Desktop ou Conector local do Windows. `auth.negotiate(options)` usa Kerberos local com `spn` opcional. Para permitir NTLM pelo Windows Negotiate, use `ntlmFallback: true`. `kerberosOnly: true` tem prioridade. A negociação não consome a nova tentativa do script.

### Dados criptográficos

Use texto ou `Uint8Array`. Com `const c = tgam.crypto`, use `c.hash("SHA-256", data)`, `c.digest("SHA-256").update(a).update(b).finish("base64")` ou `c.hmac("SHA-256", key, data)`. Os resumos incluem MD5, SHA-1, SHA-2 e SHA-3. As opções de saída incluem `hex`, `base64`, `base64url`, `bytes` e `text`.

Use `c.sign(options, data)` e `c.verify(options, data, signature)` com chaves PEM para RSA, RSA-PSS, ECDSA ou EdDSA. Uma assinatura divergente retorna falso. Uma chave inválida ou algoritmo incompatível gera erro. A API resolve chaves como `{ personal: "signingKey" }` sem retornar o valor armazenado ao script.

`const encrypted = c.encrypt({ key }, data)` usa AES-GCM por padrão. Use `c.decrypt({ key, iv: encrypted.iv, tag: encrypted.tag }, encrypted.data)` para recuperar os bytes. Uma falha de autenticação gera erro. As opções incluem `aad`, `keyEncoding`, `encoding`, AES-CBC, AES-CTR e RSA-OAEP.

### Cookies da API

Abra **Cabeçalhos → Gerenciador de cookies** para importar, editar e limpar cookies ou desativar o tratamento automático neste dispositivo ou requisição. Por padrão, o armazenamento dura a sessão da aba. O armazenamento persistente mantém os cookies neste perfil do navegador após sair. Cada conta, espaço de trabalho, ambiente e host de execução mantém cookies separados. O cabeçalho Cookie manual tem prioridade. Redirecionamentos e novas tentativas reavaliam os cookies.

Em qualquer fase, `const jar = tgam.cookies.jar` dá acesso a `jar.list(url)`, `jar.get(url, name, path)`, `jar.set(url, "id=42; Path=/; HttpOnly")`, `jar.delete(url, name, path)` e `jar.clear(url)`. O caminho é opcional. O acesso por scripts inclui cookies HttpOnly e, por padrão, abrange o domínio original da requisição. O gerenciador também oferece domínios selecionados ou acesso irrestrito dentro do armazenamento atual.

### Pacotes do espaço de trabalho

Em **Conta → Configurações → Espaço de trabalho → Pacotes**, escolha o espaço, pesquise no npm público e selecione a versão exata. Confira as dependências diretas e transitivas, o uso e os tamanhos antes de ativar. Fixe uma versão para ignorá-la em atualizações em lote. Desafixar mantém a versão instalada. Exporte ou importe o manifesto com o arquivo de bloqueio ou restaure uma revisão anterior. As alterações afetam os próximos envios.

Após instalar `is-odd`, use `tgam.package("is-odd")(3)` em um script ou biblioteca. Chamadas diretas `tgam.package(name)` com nomes dinâmicos carregam todo o manifesto. Use nomes literais para reduzir o download. O TGAM resolve ambas as fases e os scripts herdados antes de iniciar a requisição. Novas tentativas mantêm esses pacotes. No desktop, o TGAM verifica e armazena os arquivos em cache por hash. Defina o limite como zero para desativar o cache.

O TGAM prepara o JavaScript sem executar scripts de instalação. Os pacotes não têm acesso a `tgam` nem às APIs do sistema. Use funções síncronas com argumentos e retornos JSON. Módulos nativos, DOM e APIs do Node são incompatíveis. O limite é de 4 MiB por pacote, 16 MiB por espaço de trabalho e 10 MiB por envio.

### Trechos de código, console e visualizações

Abra **Trechos de código** no editor de scripts. Escolha uma fase e salve um trecho pessoal ou compartilhado. **Inserir** copia o texto para o script. Use `${1:value}` como campo editável e Tab para avançar. Alterações posteriores preservam o código já inserido.

O **Console** reúne as saídas dos seus envios nas abas de requisição, independentemente do histórico. Filtre por envio, requisição, ambiente, fase ou severidade. Copiar e exportar usam as entradas filtradas. Por padrão, os dados duram apenas a sessão. Configure limites de tamanho e retenção para mantê-los neste dispositivo. O texto exibido pode incluir credenciais.

Use `tgam.result.visualize("Order", "<p>{{id}}</p>", { id: "001" })` em qualquer fase. Abra **Visualizar** junto à resposta. O modelo é executado no frontend em ambiente isolado. O Handlebars e o JavaScript embutido recebem apenas os dados fornecidos, disponíveis em `window.data`. Recursos externos são bloqueados por padrão. Em Configurações, selecione domínios ou acesso sem restrições para este dispositivo. Scripts externos podem ler os dados da visualização.
