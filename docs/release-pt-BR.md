# Histórico de alterações do TG API Manager

## 2.0.0 · 30 de dezembro de 2026

Além de REST, o TGAM agora oferece suporte a SOAP. Com o **Conector local**, você pode parear uma aba do navegador com o TGAM Desktop para enviar requisições da sua máquina, usar arquivos locais e acessar APIs pela VPN.

### Atualização da versão 1.0.0

- Faça backups separados do servidor e do Desktop. Ao atualizar o Desktop, substitua também o `tgam-mcp` pela versão correspondente. O guia offline **Manutenção do TGAM** explica como atualizar a instalação e reverter a atualização.
- **Confira a primeira reimportação.** A atualização remove os vínculos e os dados de comparação das importações anteriores e recupera os IDs externos quando possível. O TGAM agora identifica as requisições pelo ID externo no caminho de destino escolhido. Compare os valores locais com os do arquivo campo a campo. Os itens ausentes do arquivo permanecem intactos.
- As exportações em **TGAM Native JSON** agora usam a versão 1.3 e incluem ambientes de coleções e pastas. O TGAM continua lendo arquivos das versões 1.0 a 1.3.
- Revise a conversão de scripts do Postman e do Requestly na importação e na exportação. Na exportação, a tradução é opcional e vem desativada por padrão. Compare e edite a cópia que vai para o arquivo sem alterar os scripts salvos.

### SOAP e documentação de APIs

- Selecione as operações SOAP de um WSDL 1.1 ou 2.0. Cada importação cria novas requisições. Edite o envelope completo, o XML do corpo ou um formulário gerado a partir do esquema. Valide o XML com XSD, configure o WS-Security e envie anexos SwA ou MTOM.
- Publique um contrato WSDL 1.1 ou exporte a documentação interativa do **WSDL Web** em ZIP. Para REST, configure o **Swagger UI** para várias requisições de uma vez, resolva conflitos entre operações e visualize os rascunhos antes de salvar. Agentes MCP podem propor e validar alterações no Swagger UI.

### Envio e inspeção de requisições

- Use métodos HTTP personalizados, substitua cabeçalhos gerados e controle os redirecionamentos. No Desktop ou no Conector local, **Enviar como escrito** envia sua mensagem HTTP/1.1 sem acrescentar dados de autorização nem seguir redirecionamentos.
- Confira cada redirecionamento e nova tentativa em **Requisição enviada**. Você pode capturar os bytes do tráfego HTTP ou guardar os corpos completos das requisições e respostas no histórico criptografado do Desktop.
- O OAuth 2.0 agora aceita os fluxos de senha e implícito, código de autorização sem PKCE e tokens informados manualmente. Escolha o tipo e o prefixo do token e defina onde enviá-lo. Você também pode configurar um endpoint separado para renovação.

### Ambientes e credenciais

- Use o ambiente de desenvolvimento em Pedidos e o de homologação em Faturamento. Cada coleção ou pasta pode ter seu próprio ambiente ativo. Crie uma cópia privada de um ambiente compartilhado e escolha quais valores publicar no espaço de trabalho.
- Mova um valor literal para o **Cofre** e use `{{vault:apiToken}}` para exigir uma variável segura. Configure listas de destinos para receber um aviso antes de enviar credenciais a uma origem desconhecida.

### Scripts e resultados de testes

- Chame uma requisição salva com `await tgam.send("Login")`, reutilize bibliotecas de scripts e pacotes npm e carregue dados em JSON ou CSV. Com sua autorização, os scripts podem consultar bancos de dados usando perfis locais pelo Desktop ou pelo Conector local.
- Exiba resultados em tabelas ordenáveis, gráficos ou visualizações HTML. No Windows, o WebView2 expõe `__TAURI_INTERNALS__` nas visualizações em sandbox. O acesso ao documento pai continua bloqueado. Ainda não foi verificado se os scripts podem chamar comandos nativos.
- **As suítes de testes estão disponíveis em modo de simulação.** Explore cenários e relatórios sem enviar requisições. Os testes e relatórios ficam na memória até você sair do espaço de trabalho.

### Equipes e Desktop

- O proprietário do espaço de trabalho pode delegar a gestão de membros a gerentes e permitir que convidados consultem e executem requisições. Defina permissões separadas para usar, revelar, substituir e exportar valores de variáveis seguras compartilhadas.
- Administradores podem habilitar o autocadastro, a verificação por e-mail, a aprovação de cadastros e o acesso pelo GitHub. Transfira um espaço de trabalho entre instalações com a mesma versão do esquema e associe os membros a contas existentes.
- Personalize o tema e escolha idiomas diferentes para a interface e a ajuda de scripts. Os guias offline estão disponíveis em inglês, português do Brasil e japonês.
- Ajuste as permissões do MCP por agente. Atualize os registros antigos para usar essas opções. No Windows, corrigimos uma falha que podia interromper a conexão na primeira chamada de ferramenta do MCP.

## 1.0.0 · 22 de dezembro de 2026

**Primeira versão estável** · Um espaço de trabalho REST auto-hospedado para indivíduos e pequenas equipes confiáveis.

Salve uma requisição uma vez e escolha onde ela será executada. Abra-a no navegador para acessar um serviço do seu servidor TGAM, ou abra-a no ambiente de desktop para acessar um servidor de desenvolvimento localizado em `localhost` ou uma API privada através da sua VPN. Ambos os clientes se conectam à mesma instalação. O indicador **Servidor** ou **Desktop** informa qual máquina enviará a requisição.

### Crie uma coleção em equipe

- Organize as requisições em pastas ordenadas e compartilhe links diretamente para um espaço de trabalho ou uma requisição específica. Os proprietários dos espaços de trabalho controlam a participação dos usuários e podem atribuir um ícone e uma cor próprios a cada espaço de trabalho.
- “Enviar” executa o rascunho da aba atual. “Salvar” grava as alterações feitas. Se um colega de equipe salvar a requisição primeiro, compare as mudanças antes de decidir quais delas manter.
- Herde cabeçalhos e informações de autorização, alterne entre ambientes e mantenha valores pessoais em arquivos criptografados. Compartilhe uma requisição com a equipe, sendo que cada pessoa forneça suas próprias credenciais.

### Da requisição à resposta

- Envie requisições do tipo GET, POST, PUT, PATCH, DELETE, HEAD, OPTIONS e **QUERY com corpo**. Mantenha os parâmetros da URL em sincronia com o editor e envie dados JSON intencionalmente malformados para testar o mecanismo de tratamento de erros.
- Edite a fonte original com sugestões de scripts e variáveis, personalize os atalhos e organize a resposta ao lado ou abaixo da requisição. Opcionalmente, remova os comentários em JSON ao enviar o arquivo, preservando, no entanto, a fonte original modificada.
- Misture texto e arquivos em corpos multipart ordenados, substitua partes individuais ou envie dados binários a partir de um arquivo ou de um editor hexadecimal. As seleções de arquivos permanecem na máquina onde foram feitas.
- Reveja o destino, acompanhe o andamento do processo de transferência e cancele o envio, se necessário. Examine cada tentativa individual, visualize os dados da resposta e baixe o conteúdo original, mesmo que a API retorne um erro HTTP.
- Utilize o código de autorização OAuth 2.0 com PKCE S256, autorização por dispositivo ou credenciais do cliente. Inspecione, atualize e revogue os tokens. As aplicações web e desktop devem manter autorizações criptografadas separadamente.

### Automatize verificações e investigue falhas

- Execute o JavaScript antes de uma requisição e após a resposta dela. Herde scripts de um espaço de trabalho, coleção ou pasta; sobrescreva-os por fase ou ignore-os em determinadas ocasiões.
- Altere a requisição enviada, inspecione os bytes da resposta, relate os resultados dos testes e solicite uma tentativa de reenvio. Analise a saída do console e os resultados dos testes juntamente com a resposta recebida. A interface e os guias offline estão disponíveis em inglês, português do Brasil e japonês. Você pode escolher outro idioma para a referência de scripts e a ajuda no editor.
- Conecte o **Codex, Claude Code ou Antigravity** através do aplicativo complementar MCP para desktop. Um agente pode examinar um rascunho aberto, propor alterações e enviar requisições. O MCP inicia desativado; escolha os espaços de trabalho, ferramentas, o modo de aprovação e os detalhes das respostas aos quais os agentes terão acesso.

### Importe coleções e publique a documentação

- Analise previamente as importações, verifique os valores sensíveis e as conversões de scripts, resolva conflitos e desfaça operações em lotes que sejam elegíveis para reverter. O TGAM Native JSON 1.2 preserva as definições compartilhadas, os scripts e a documentação. Você também pode importar arquivos dos formatos Native 1.0 e 1.1.
- Importe as coleções do Postman versões 2.0 e 2.1, o Requestly versões 1.0.0 e 1.1.0, o OpenAPI versões 3.0 a 3.2 e o Swagger versão 2.0. Exporte o Postman versão 2.1, o Requestly versão 1.0.0 ou o OpenAPI versões 3.1 e 3.2. Escolha o OpenAPI versão 3.2 para documentar as operações de consulta (QUERY).
- Alterne entre edição visual, formato Markdown e visualização prévia do conteúdo. Adicione imagens, exemplos e esquemas reutilizáveis, e então revise o que os leitores verão antes de exportar um arquivo ZIP com o formato Swagger UI.

### Hospede sua própria instalação

- Instale o servidor Linux x86-64 offline utilizando o Docker Engine e o Compose. O arquivo contém duas imagens: uma para a API e o cliente web, e outra para o PostgreSQL. Utilize o protocolo HTTP loopback, o HTTPS direto ou um proxy reverso HTTPS, incluindo implementações que utilizem prefixos de caminho específicos.
- Convide usuários usando links de ativação únicos. Gerencie o processo de recuperação de dados, associe um fornecedor de OpenID Connect ou habilite o uso de códigos de autenticação com backups de uso único. A configuração do navegador e o processo de login permitem o preenchimento automático de senhas.
- Diagnostique o serviço, crie backups encriptados, restaure uma instalação e reverta uma atualização. O ambiente de desktop possui um backup encriptado separado para o histórico local, as autorizações e as preferências do usuário.

### Downloads para desktop e compatibilidade

| Plataforma                   | Escolha esta configuração.                                                                                      |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Linux x86-64                 | Configuração genérica baseada no Debian 12, com WebKitGTK 4.1 e Secret Service instalados.                      |
| Nobara 44 x86-64             | Compilação nativa para sistemas compatíveis com as características da CPU do host de lançamento.                |
| Windows 10 ou posterior, x64 | O Windows ZIP requer o WebView2 Evergreen e o Credential Manager.                                               |
| macOS 13 ou posterior        | App universal para dispositivos com processador Apple Silicon e Intel, com armazenamento integrado no Keychain. |

Mantenha o cliente de espaço de trabalho e o respectivo arquivo `tgam-mcp` juntos. No macOS, o componente complementar está integrado ao aplicativo. Os executáveis para Linux e Windows não são assinados digitalmente. O aplicativo para Mac é assinado de forma temporária e não possui notarização oficial; portanto, o Gatekeeper pode bloqueá-lo. Os testes nativos no Mac ainda estão em andamento, e a versão padrão do aplicativo não inclui o recurso de seleção de senhas específico para domínios da Apple.

**Vindo de uma versão de pré-lançamento?** Faça backup dos dados do servidor e do desktop separadamente. Atualize o cliente de desktop e o servidor juntos para o protocolo 2. Se a instalação não possui um administrador, execute `./tgam recover-admin` no servidor e selecione a conta existente. Abra `docs/index.html` em qualquer distribuição extraída para consultar as instruções de configuração e recuperação.
