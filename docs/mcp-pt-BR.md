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

- Todos os agentes associados ao perfil compartilham a mesma política. Os nomes dos clientes informados por eles são apenas rótulos. Restrinja os espaços de trabalho para **Todos** (membros atuais e futuros), **Nenhum** ou **Selecionados**. O sistema de backend ainda verifica os direitos do usuário conectado, incluindo operações reservadas apenas ao proprietário do espaço de trabalho.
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

Use `preview_import` com conteúdo de código fonte incorporado e revise quaisquer conflitos antes de aplicá-lo. `export_definitions` retorna uma representação mascarada ou um arquivo ZIP com a documentação em formato Base64. Analise os avisos e o público-alvo relacionados à exportação antes de distribuí-la. As exportações mascaradas não são adequadas como backups sem perda de dados.

Alterações em imagens gerenciadas requerem autorização documental. Para exportações via OpenAPI ou Swagger UI que incluam imagens gerenciadas ou incorporadas, utilize a caixa de diálogo de exportação TGAM para verificar cada imagem individualmente. O formato JSON 1.2 nativo permite a inclusão de anexos internos e valores de requisição comentados. O envio do código-fonte original em blocos JSON incompletos, com a funcionalidade de remoção de comentários ativada, requer aprovação explícita.

`preview_request` prepara a requisição sem o uso de nenhum “hook” ou operações de E/S diretas. `send_request` aceita um ID salvo, um rascunho com alterações ou um patch temporário para a requisição. Esse patch afeta apenas essa execução específica. O conteúdo do rascunho temporário ou as opções de autenticação têm prioridade, e patches que gerem conflitos são rejeitados. Use `skipScripts` de forma explícita. Compare separadamente o status HTTP, eventuais falhas no transporte de dados e o resultado da execução do script. Para operações lentas, utilize `background`, `get_result` e `cancel_request`. Algumas operações podem exigir interação do usuário através do navegador; também é possível que o processo seja interrompido antes que o TGAM seja concluído. As inscrições no Codex utilizam um tempo limite de 180 segundos para a conclusão das operações.

O usuário vincula cada arquivo local a uma posição na requisição. Um vínculo ausente impede o envio. Alterações de arquivo ou destino podem exigir revisão. Anexos temporários especificam `slot`, `name` e exatamente um dos campos `text` ou `base64` canônico. Cada anexo pode ter até 4 MiB após a decodificação, dentro da mensagem de 8 MiB do protocolo. Indique explicitamente o conteúdo vazio. Os scripts não podem escolher novos caminhos locais. O método e o corpo, incluindo QUERY e dados binários, seguem as regras do envio nativo.

Use `read_response` para um ponteiro JSON na pré-visualização ou para um intervalo de bytes em formato hexadecimal ou base64 (até 24 KiB). Consulte a sua fonte. Apenas um download completo e que mantenha o conteúdo original fornecerá os bytes originais. Resultados de grande porte retornarão páginas de texto em formato JSON. Continue usando `read_page` e `nextOffset`, em unidades UTF-16. Para restringir seleções muito extensas, utilize esses recursos apropriadamente. A sessão armazena até quatro resultados divididos em páginas, seis propostas e vinte execuções. A reconfiguração do acesso ou o encerramento da sessão invalidará os identificadores utilizados.

## Preferências de idioma

Use `get_language_preferences` sem especificar um espaço de trabalho para ler os idiomas suportados, configurados e efetivamente utilizados pela conta conectada. Utilize `preferredContentLanguage` como referência para descrições e documentação, a menos que o usuário especifique outro idioma. O idioma da conversa é escolhido pelo usuário e pelo agente responsável pela interação.

Use `set_language_preferences` com um ou ambos os campos. Defina `applicationLanguage` como `system`, `en-US`, `pt-BR` ou `ja-JP`. Defina `scriptingLanguage` como `application` ou um idioma suportado. Por exemplo, use `{"applicationLanguage":"ja-JP","scriptingLanguage":"en-US"}` para uma interface em japonês com ajuda de script em inglês. Esses ferramentas de conta possuem opções separadas de permissões: o “Observador” só pode ler os dados; o “Assistido” solicita confirmação antes de salvar qualquer alteração.
