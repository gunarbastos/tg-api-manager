# MCP local no TGAM Desktop

Use o TGAM ao desenvolver um API REST. Peça a um agente que compare as rotas da aplicação com sua coleção salva, execute uma solução temporária, inspecione os testes que falharam e visualize uma atualização que inclua tanto as requisições quanto o código escrito em Markdown, além dos próprios testes. Experimente primeiro o [MCP Lab](mcp-qa.md) com dados descartáveis.

## Conecte-se

1. Mantenha o `tgam-mcp` ao lado do `tgam` (ambos têm a extensão `.exe` no Windows). Abra a espaço de trabalho, faça login, desbloqueie o dispositivo e finalize o processo de recuperação. Abra **Configurações → MCP → Acesso** ou use o botão de status do MCP na barra de ferramentas. O recurso “bridge” está desativado por padrão; escolha um modo, marque a opção **Ativar MCP** e clique em **Salvar configurações**. Uma janela por perfil de aplicação pode ser utilizada por vez.
2. Em **Agentes**, inspecione o caminho e confirme a instalação para cada host. As versões de desenvolvimento utilizam perfis de sandbox localizados no diretório de dados do aplicativo; elas nunca são registradas nos hosts normais. Expanda a opção **Configuração manual** para obter as informações exatas necessárias. Para uma configuração manual, o comando deve apontar para um arquivo binário correspondente e seu único argumento deve ser o arquivo de sessão desse perfil. Nunca copie o conteúdo do arquivo diretamente para um agente.
3. Reinicie a sessão do host. Solicite a lista de espaços de trabalho (`list_workspaces`). Se alguma ferramenta estiver faltando, verifique a janela de login, a opção de seleção do modo e do método de acesso, e então atualize a lista de espaços de trabalho ou inicie uma nova sessão. Um perfil off-line ou desativado não disponibiliza nenhuma ferramenta útil. Uma lista desatualizada não pode contornar as verificações de acesso atuais.

| Anfitrião                                             | Configuração do usuário em um perfil de lançamento                                                |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| [Codex](https://developers.openai.com/codex/mcp/)     | `$CODEX_HOME/config.toml` ou `~/.codex/config.toml`, tabela `mcp_servers.tgam`                    |
| [Claude Code](https://code.claude.com/docs/en/mcp)    | `~/.claude.json` ou `.claude.json`, localizado em `CLAUDE_CONFIG_DIR`; entrada `mcpServers.tgam`. |
| [Antigravidade](https://antigravity.google/docs/mcp/) | `~/.gemini/config/mcp_config.json`, entrada `mcpServers.tgam`                                     |

A verificação de detecção procura por um perfil ou um arquivo executável. Ela não consegue determinar a compatibilidade do host, nem as políticas empresariais ou as configurações personalizadas do projeto. O TGAM copia o arquivo binário local para um diretório com versão e endereço de conteúdo específico. Ao abrir uma versão diferente do software, é possível obter atualizações para componentes mais antigos ou ausentes. É necessário analisar cada atualização antes de instalá-la; você também pode adiá-la ou ignorá-la. Gerações mais recentes de protocolos, entradas conflitantes, arquivos vinculados, documentos inválidos ou perfis alterados requerem revisão cuidadosa. O formato JSON pode sofrer alterações; por isso, é necessário fechar todos os editores de configuração simultaneamente antes de prosseguir. A remoção de uma configuração afeta apenas aquele registro específico; outros hosts, registros manuais e processos em execução podem continuar tendo acesso ao sistema. Para revogar o acesso, desmarque a opção **Ativar MCP** e selecione **Salvar configurações**.

O Codex CLI e o aplicativo Codex podem utilizar a mesma entrada local quando utilizam o mesmo perfil. Os filtros do ferramenta de hospedagem, as aprovações e as regras de confiança do espaço de trabalho continuam valendo. Os testes realizados pelo servidor do aplicativo Codex exercitam diretamente o processo de descoberta e as chamadas necessárias; no entanto, não envolvem a seleção de modelos, políticas de aprovação interativas ou clientes gráficos. Consulte o [Guia de Configuração do Codex](https://learn.chatgpt.com/docs/config-file/config-basic) e a [Especificação MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports).

## Modelo de permissões

- Todos os agentes herdam uma política padrão. Selecione um agente registrado para ajustar ou redefinir campos individuais. Atualize os registros antigos para usar o descritor do agente. O arquivo `mcp-session.json` usa a política padrão. Os nomes dos clientes informados por eles são apenas rótulos. Restrinja os espaços de trabalho para **Todos** (membros atuais e futuros), **Nenhum** ou **Selecionados**. O sistema de backend ainda verifica os direitos do usuário conectado, incluindo operações reservadas apenas ao proprietário do espaço de trabalho.
- **Observador** inspeciona e visualiza os conteúdos de forma preliminar. **Assistido** é o modo padrão e solicita aprovação antes de realizar qualquer ação. **Acesso total** automatiza as alterações permitidas e as envia imediatamente. Operações como exclusões, importações de arquivos, desfazer várias alterações de uma só vez, descartar rascunhos, remover conteúdos pessoalmente, conceder permissões ou selecionar arquivos ainda requerem revisão. O agente não pode aprovar as ações por conta própria.
- Em **Permissões avançadas**, desative ferramentas ou funcionalidades individuais. O controle de alternância entre ferramentas realiza essa operação. Ferramentas relacionadas podem fornecer informações sobrepostas; por exemplo, as opções de exportação e alteração de pré-visualizações podem incluir definições. Utilize a seleção do espaço de trabalho para excluir dados específicos. Desative a execução e a edição de scripts separadamente. Scripts compartilhados podem tentar realizar requisições novamente ou gravar variáveis. Analise scripts não confiáveis antes de executá-los.
- Restrições de destino e limites temporais de um minuto entram em vigor imediatamente após a configuração. É possível habilitar a revisão dos dados enviados a partir de origens HTTP(S) confiáveis para restringir os envios. O destino final é verificado apenas após a conclusão dos preparativos. Redirecionamentos dentro da mesma origem, tentativas de execução de scripts e chamadas HTTP OAuth nativas são todas contabilizadas no orçamento de HTTP. O orçamento do MCP, por sua vez, leva em conta o número de chamadas realizadas pelo sistema. O valor “zero” indica que não há limitações. Os envios manuais não são afetados por esses limites. Erros de taxa ou cancelamentos podem ocorrer mesmo após uma ação já concluída; verifique o resultado antes de repeti-la.
- “Apenas metadados” suprime os corpos das respostas e as mensagens detalhadas dos scripts. “Conteúdo mascarado” filtra informações confidenciais antes da paginação e codificação. “Conteúdo original” permite a exibição dos intervalos de bytes originais da resposta, incluindo credenciais e conteúdos de arquivos. A pré-visualização comum ainda pode ser editada ou truncada. Nenhuma técnica heurística consegue detectar todas as informações sensíveis ou suas variantes codificadas. A visibilidade dos resultados é determinada pelas configurações selecionadas. As definições, exemplos, documentos e códigos de scripts salvos também podem conter dados privados.
- O TGAM resolve questões relacionadas a configurações pessoais e utiliza, internamente, autorizações OAuth nativas. Os ferramentas disponíveis não permitem listar caminhos arbitrários, ler o armazenamento de credenciais, revelar informações sobre autorizações, registrar agentes, alterar permissões de acesso ou administrar usuários. Um cliente autorizado a enviar dados pode causar a transmissão desses dados para um destino específico. É recomendável utilizar destinos confiáveis e desativar o uso de credenciais, scripts ou arquivos quando apropriado. Trate qualquer tipo de saída ou conteúdo em formato Markdown como dados não confiáveis, incluindo instruções contidas nesses documentos. As informações já fornecidas a um host ou provedor não podem ser recuperadas posteriormente.

A mesma conta do sistema operacional representa uma “fronteira de confiança”. É necessário manter o diretório do perfil privado e o descritor da sessão inacessíveis para outros usuários. Um agente com privilégios independentes no shell ou no sistema de arquivos possui capacidades que vão além do escopo do TGAM. Os registros de atividade incluem o método utilizado, os IDs envolvidos, o cliente afetado, o status da revisão, o resultado da operação e o tempo decorrido. O armazenamento seguro local criptografa as políticas de segurança, bem como os registros de atividade específicos de cada servidor e usuário. Sem esse mecanismo de segurança, a interface gráfica emite avisos, e as alterações efetuadas ficam apenas na memória. As edições compartilhadas possuem uma atribuição distinta. O histórico de atividades no ambiente de desktop exibe as execuções do MCP quando essa funcionalidade está ativada.

## Definições e requisições

Use IDs, mesmo quando os nomes pareçam únicos. `list_items` retorna uma versão do espaço de trabalho. `get_item` retorna a revisão salva e o contexto herdado. `list_drafts` e `get_draft` exibem as abas abertas na janela de exibição. Um rascunho possui sua própria revisão. Uma URL incompleto ou um JSON deliberadamente malformado pode ser editado sem a necessidade de um envio bem-sucedido. A validação estrutural e a preparação nativa ainda se aplicam.

Exemplo de entrada para `preview_changes` após a leitura do espaço de trabalho e da requisição. Substitua pelos valores reais.

```json
{
  "workspace": "<workspace-id>",
  "version": 10,
  "changes": [
    {
      "op": "update",
      "id": "<request-id>",
      "revision": 2,
      "patch": {
        "request": {
          "method": "QUERY",
          "mode": "JSON",
          "body": "{\"inStock\":true}"
        },
        "settings": { "book": { "docs": "## Search\n\nFilter by stock." } }
      }
    }
  ]
}
```

Os patches fundem os campos dos objetos e substituem os arrays na ordem correta. Valores que não foram alterados ou que foram mascarados são omitidos. Use as operações `create`, `duplicate`, `move`, `update` ou `delete`. Para criar um novo elemento pai, utilize o comando `alias`; nas referências posteriores a esse novo elemento pai, use `$alias`. Verifique a pré-visualização das alterações e envie sua proposta para a função `apply_changes` dentro de cinco minutos. Qualquer alteração no ambiente de trabalho durante esse período exigirá uma nova pré-visualização. A operação `undo_changes` aplica-se apenas ao último lote de alterações válidas na versão atual. Edições em rascunho possuem um recurso separado para desfazer as alterações de forma simplificada. O salvamento de um rascunho é um processo explícito. Verifique eventuais conflitos entre as alterações e preserve os dados mais recentes.

Para SOAP, envie o texto dos documentos WSDL e XSD locais a `preview_import` como pares `{name, content}` em `sources`. O servidor não baixa os metadados. Escolha uma coleção SOAP para as requisições geradas. Uma falha SOAP pode reprovar o teste independentemente do status HTTP. Use TGAM Native JSON para preservar os dados.

Use `preview_import` com conteúdo de código fonte incorporado e revise quaisquer conflitos antes de aplicá-lo. `export_definitions` retorna uma representação mascarada ou um arquivo ZIP com a documentação em formato Base64. Analise os avisos e o público-alvo relacionados à exportação antes de distribuí-la. As exportações mascaradas não são adequadas como backups sem perda de dados.

Use `parent` para definir o destino. Em `fields`, escolha `local` ou `incoming` para cada caminho. Ative `options.mergeSpec` para comparar IDs de operação estáveis em Swagger e OpenAPI. WSDL sempre cria requisições. Use `options.externalIds` para exportar IDs externos sem prefixo.

Para usar a versão atual do formato nativo, omita `format` ou informe `TGAM Native JSON` em `export_definitions`. Os arquivos incluem `"format": "TGAM"` e `"version": "1.3"`. A ferramenta `preview_import` detecta automaticamente as versões de 1.0 a 1.3.

Para coleções do Postman e do Requestly, `export_definitions` envia os scripts como foram salvos por padrão. Use `options.translate=true` para traduzir. Em `options.scriptChoices`, use cada chave `scripts[].key` retornada com a ação `action` definida como `Translate`, `As written`, `Comment out` ou `Omit`. O campo opcional `code` substitui a cópia de saída apenas nessa chamada. Confira os avisos antes de usar o arquivo.

Alterações em imagens gerenciadas requerem autorização documental. Para exportações via OpenAPI ou Swagger UI que incluam imagens gerenciadas ou incorporadas, utilize a caixa de diálogo de exportação TGAM para verificar cada imagem individualmente. O formato TGAM Native JSON permite a inclusão de anexos internos e valores de requisição comentados. O envio do código-fonte original em blocos JSON incompletos, com a funcionalidade de remoção de comentários ativada, requer aprovação explícita.

`preview_request` prepara a requisição sem o uso de nenhum “hook” ou operações de E/S diretas. `send_request` aceita um ID salvo, um rascunho com alterações ou um patch temporário para a requisição. Esse patch afeta apenas essa execução específica. O conteúdo do rascunho temporário ou as opções de autenticação têm prioridade, e patches que gerem conflitos são rejeitados. Use `skipScripts` de forma explícita. Compare separadamente o status HTTP, eventuais falhas no transporte de dados e o resultado da execução do script. Para operações lentas, utilize `background`, `get_result` e `cancel_request`. Algumas operações podem exigir interação do usuário através do navegador; também é possível que o processo seja interrompido antes que o TGAM seja concluído. As inscrições no Codex utilizam um tempo limite de 180 segundos para a conclusão das operações.

O usuário vincula cada arquivo local a uma posição na requisição. Um vínculo ausente impede o envio. Alterações de arquivo ou destino podem exigir revisão. Anexos temporários especificam `slot`, `name` e exatamente um dos campos `text` ou `base64` canônico. Cada anexo pode ter até 4 MiB após a decodificação, dentro da mensagem de 8 MiB do protocolo. Indique explicitamente o conteúdo vazio. Os scripts não podem escolher novos caminhos locais. O método e o corpo, incluindo QUERY e dados binários, seguem as regras do envio nativo.

Use `read_response` para um ponteiro JSON na pré-visualização ou para um intervalo de bytes em formato hexadecimal ou base64 (até 24 KiB). Consulte a sua fonte. Apenas um download completo e que mantenha o conteúdo original fornecerá os bytes originais. Resultados de grande porte retornarão páginas de texto em formato JSON. Continue usando `read_page` e `nextOffset`, em unidades UTF-16. Para restringir seleções muito extensas, utilize esses recursos apropriadamente. A sessão armazena até quatro resultados divididos em páginas, seis propostas e vinte execuções. A reconfiguração do acesso ou o encerramento da sessão invalidará os identificadores utilizados.

## Variáveis seguras

O envio aceita referências do Vault. A prévia em `preview_request` e os scripts não revelam o valor armazenado. **Conteúdo original** pode revelar segredos devolvidos pelo servidor em `read_response`. As escolhas pessoais de destino são independentes da lista de origens confiáveis do MCP.

Habilite a ferramenta, a edição de variáveis compartilhadas e a atualização de itens. Informe `workspace`, `id`, `revision` e `key`. Use `create_secure_variable` para criar, `secure_variable` para proteger e `set_secure_variable` para definir o valor. Omita `value` ao definir para digitá-lo em particular no Desktop. Substituições exigem revisão. Valores enviados pelo agente podem ficar na conversa.

`undo_secure_variable` só desfaz a conversão desta sessão se a revisão continuar igual. O modo assistido pede confirmação antes de tornar um valor preenchido legível. O acesso total dispensa a confirmação. O observador não pode alterar valores. Não há ferramenta de leitura direta. Scripts podem ler e copiar valores compartilhados.

## Preferências de idioma

Use `get_language_preferences` sem especificar um espaço de trabalho para ler os idiomas suportados, configurados e efetivamente utilizados pela conta conectada. Utilize `preferredContentLanguage` como referência para descrições e documentação, a menos que o usuário especifique outro idioma. O idioma da conversa é escolhido pelo usuário e pelo agente responsável pela interação.

Use `set_language_preferences` com um ou ambos os campos. Defina `applicationLanguage` como `system`, `en-US`, `pt-BR` ou `ja-JP`. Defina `scriptingLanguage` como `application` ou um idioma suportado. Por exemplo, use `{"applicationLanguage":"ja-JP","scriptingLanguage":"en-US"}` para uma interface em japonês com ajuda de script em inglês. Esses ferramentas de conta possuem opções separadas de permissões: o “Observador” só pode ler os dados; o “Assistido” solicita confirmação antes de salvar qualquer alteração.

## Documentar uma API com o Swagger UI

Em **Configurações → MCP → Acesso → Permissões avançadas**, veja o grupo **Swagger UI**. A atualização mantém a seleção de ferramentas já salva. Ative as novas ferramentas que deseja usar, salve as configurações e atualize a lista de ferramentas no agente. Use `list_items` para encontrar o ID de uma coleção (API), pasta ou requisição. Todas as chamadas a seguir precisam do ID do espaço de trabalho.

| Ferramenta                  | Função                                                 | Origem padrão                   |
| --------------------------- | ------------------------------------------------------ | ------------------------------- |
| `get_swagger_configuration` | Consultar inclusão, herança, definições e exemplos     | Versão salva                    |
| `preview_swagger_setup`     | Sugerir alterações ou revisar uma proposta             | Rascunho                        |
| `stage_swagger_setup`       | Aplicar a proposta revisada às abas abertas sem salvar | Apenas propostas para rascunhos |
| `validate_swagger`          | Verificar a API com as regras de publicação do TGAM    | Versão salva                    |
| `open_swagger_preview`      | Mostrar a API no Desktop para revisão                  | Versão salva                    |

Defina `source` como `"draft"` para incluir as alterações não salvas na aba ativa do espaço de trabalho. A chave `draft` retornada por `list_drafts` seleciona uma aba específica e indica que a origem é o rascunho. Informe a `revision` local para detectar se o rascunho mudou. A chave por si só seleciona esse item. Inclua também `id` para escolher outro item na mesma aba do espaço de trabalho. Resolva primeiro as ambiguidades ou os conflitos entre rascunhos. O acesso a rascunhos exige `get_draft`. A leitura da versão salva ignora as abas.

O modo Observador permite consultar, sugerir, validar e abrir a pré-visualização. Ao abrir, o foco pode mudar para outra aba. Nenhuma requisição é enviada à API. A revisão das imagens e a confirmação de cada envio pelo botão Try it out continuam obrigatórias. O modo Assistido pede uma confirmação por lote ao aplicar as mudanças aos rascunhos ou às definições salvas. O modo Acesso total executa automaticamente as edições permitidas. Todos os modos respeitam as restrições por espaço de trabalho e método. A permissão de documentação cobre os campos de publicação. A de exemplos cobre os modelos e a publicação de exemplos. Para criar um modelo e vinculá-lo, são necessárias as duas permissões.

### Configurar, verificar e apresentar um rascunho

1. Chame `get_swagger_configuration` com `{"workspace":"<workspace>","id":"<api>"}`. Para APIs e pastas, o resumo padrão mostra a cobertura e uma página dos itens abaixo delas. Use `offset` e `limit` (até 200). Para uma requisição, o padrão é `detail: "effective"`. Confira `blockedBy`, o caminho público com o prefixo, os parâmetros, o corpo, as respostas, os esquemas, os servidores e os esquemas e requisitos de segurança. O campo `origins` associa cada campo ou entrada, como `response:404`, ao ID do item que o define. Use `detail: "full"` para incluir os campos locais e os corpos dos exemplos. A opção Apenas metadados omite esses corpos. As cópias públicas têm prioridade e o TGAM mascara os dados sensíveis nas definições retornadas.
2. Chame `preview_swagger_setup`. Por exemplo, use a entrada abaixo para configurar uma pasta e outra requisição da mesma API.

```json
{
  "workspace": "<workspace>",
  "id": "<api>",
  "ids": ["<folder>", "<request>"],
  "source": "draft",
  "mode": "initial",
  "areas": [
    "inclusion",
    "paths",
    "pathParameters",
    "queryParameters",
    "requestBodies",
    "responses"
  ]
}
```

Omita `ids` para incluir todo o escopo. Selecionar uma pasta inclui os itens dentro dela e de suas subpastas. O assistente infere campos a partir dos modelos de URL, dos corpos JSON e das respostas de exemplo. As alterações em corpos de requisição e respostas incluem os esquemas vinculados. Use apenas `schemas` para atualizar os modelos vinculados já existentes. A publicação de novos exemplos vem desativada. Inclua `examples` para escolher se deseja publicar a requisição, a resposta ou ambas. Se houver um exemplo em edição em uma aba separada, resolva a edição para configurar os exemplos e as respostas daquela requisição.

Use `incremental` para manutenção. É o padrão quando alguma requisição selecionada já tem configurações de publicação. Nesse modo, as novas sugestões de inclusão começam desmarcadas. A configuração inicial já as seleciona. Nos dois modos, os caminhos e tipos existentes só mudam se você os selecionar. Campos ausentes nas amostras são preservados, assim como os esquemas compartilhados ou definidos diretamente no documento.

3. Confira os destinos em `targets`, inclusive os itens superiores, e as requisições que passam a ficar visíveis por causa deles em `indirect`. Revise também `suggestions`, `preserved`, `unchanged`, `conflicts`, `errors` e `warnings`. Um conflito no assistente impede a aplicação da proposta. Ainda pode haver erros de exportação durante uma configuração parcial. Para ajustar a proposta, chame `preview_swagger_setup` novamente com o ID retornado e as chaves reais das sugestões. O exemplo rejeita uma sugestão, altera um caminho, muda o tipo de um campo e publica uma resposta.

```json
{
  "workspace": "<workspace>",
  "proposal": "<proposal>",
  "choices": {
    "s1": false,
    "s2": { "value": "/products/{sku}" },
    "s3": { "value": "integer", "schemaName": "Product" },
    "s4": { "value": "Response Only" }
  }
}
```

Use `true` para aceitar o valor sugerido. Ao editar um caminho, o TGAM recalcula os parâmetros correspondentes. Use a proposta mais recente e confira as novas sugestões. Cada revisão substitui a proposta anterior. Também se aplicam aqui o prazo de cinco minutos, os limites da sessão e as verificações de versão do espaço de trabalho.

4. Passe `{"workspace":"<workspace>","proposal":"<latest-proposal>"}` para `stage_swagger_setup`. Aplicar aos rascunhos exige `update_draft` e, para abrir novas abas, `create_draft`. Cada aba afetada recebe uma nova revisão e permite usar `undo_draft`. Se a origem tiver mudado, confira as edições feitas nesse intervalo e gere outra proposta.
5. Chame `validate_swagger` com `{"workspace":"<workspace>","id":"<api>","source":"draft"}`. A validação verifica a API inteira para identificar conflitos entre operações. As exclusões no escopo solicitado são informativas. Confira `valid`, `diagnostics` e `imageReview`. O formato padrão é `OpenAPI 3.2.0`. Use `"format":"OpenAPI 3.1.0"` para verificar a outra versão. Um resultado válido indica que o TGAM consegue gerar a publicação. A validação segue as mesmas regras do exportador e pode deixar passar definições OpenAPI inválidas.
6. Chame `open_swagger_preview` com o mesmo espaço de trabalho, a mesma origem e o ID de uma requisição para destacar a operação. O TGAM reutiliza a aba da API. Confira `opened`, `reused`, `focused`, `excluded` e `imageReview`. Se houver imagens pendentes, uma pessoa precisa revisá-las. Quando não há alterações, a pré-visualização mostra a versão salva. Abra novamente para atualizar. Salve os rascunhos revisados explicitamente com `save_draft` ou no Desktop.

Para atualizar os dados salvos em uma única transação, comece com `source: "saved"` e passe a proposta para `apply_changes`. A operação exige permissão para atualizar definições, rejeita alterações que se sobreponham a edições não salvas e permite desfazer o lote com `undo_changes`. Esse fluxo aceita apenas propostas geradas a partir da versão salva.

### Editar a documentação sem substituir toda a definição

Use `patch.swagger` nas entradas de `preview_changes` ou em `update_draft`. Por exemplo, após aplicar uma proposta aos rascunhos, passe a chave e a revisão retornadas para `update_draft`.

```json
{
  "workspace": "<workspace>",
  "draft": "<draft>",
  "revision": 1,
  "patch": {
    "swagger": {
      "summary": "Find a product",
      "description": "Returns the product matching the supplied SKU.",
      "parameters": [
        { "in": "path", "name": "sku", "description": "Product SKU" }
      ],
      "responses": { "404": { "description": "Unknown SKU" } },
      "examples": { "<example-id>": "Response Only" }
    }
  }
}
```

Informe os valores diretamente em JSON. O campo `body` recebe um objeto de corpo de requisição. Os campos `servers`, `security` e `tagDefinitions` recebem listas. Em `schemes` e `schemas`, use o nome de cada definição como chave. Esses mapas e `responses` substituem apenas as entradas indicadas. O valor null remove a definição local de um esquema de dados ou de segurança. Usar null para um código de resposta suprime a resposta herdada. Para restaurar a herança, defina o campo de publicação local como null. Em `parameters`, identifique o parâmetro por `in` e `name` e, se quiser, informe `type`, `schema`, `description`, `required`, `enabled` ou `remove: true`. Para exemplos, escolha `None`, `Request Only`, `Response Only` ou `Full`, conforme as amostras disponíveis.

Lotes que atualizam apenas o Swagger UI retornam uma pré-visualização compacta. As demais alterações mantêm a representação habitual. Guarde o Markdown interno em `settings.book.docs`. Use alterações separadas para `swagger` e para os dados brutos de `settings.book`.

### Revisar e dispensar problemas

Use `validate_swagger` com `"severity":"warning"` para verificar recursos perdidos ou `"severity":"suggestion"` para melhorias opcionais e verificações de consistência. As contagens e `valid` ainda abrangem a API inteira. O campo `id` identifica a origem, `affected` lista as operações afetadas e `field` localiza o problema. Confira `skipped` separadamente. Um parâmetro de caminho ausente será gerado como texto obrigatório na saída. Uma referência a um modelo local ausente pode ficar sem resolução. A requisição salva permanece intacta.

Somente a pedido explícito do usuário, chame `dismiss_swagger_finding` com a versão dos dados salvos e a chave retornadas pela validação. Substitua os identificadores do exemplo. O modo Observador não permite dispensar problemas. O modo Assistido pede aprovação. São necessárias as permissões de validação e de dispensa.

```json
{
  "workspace": "<workspace>",
  "id": "<api>",
  "version": 12,
  "key": "<finding-key>",
  "dismiss": true,
  "requestedByUser": true
}
```

Use `"includeDismissed":true` para ver problemas ocultos e `"dismiss":false` para restaurar um deles. Os erros permanecem visíveis. A dispensa é pessoal e expira ao corrigir o problema nos dados salvos. Se ele voltar, será exibido novamente. Revise as correções com `preview_changes` ou atualize um rascunho e valide de novo. Confirme as propostas com o usuário antes de alterar requisições executáveis.
