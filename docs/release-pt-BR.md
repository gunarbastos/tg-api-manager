# Histórico de alterações do TG API Manager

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
