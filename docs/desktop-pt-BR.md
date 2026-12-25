# TGAM Desktop

## Instalação

Verifique o arquivo, extraia-o para um diretório de sua propriedade e mantenha ambos os executáveis juntos. No Linux x86-64, use a versão genérica (configurações padrão do Debian 12, glibc 2.36, GTK 3, WebKitGTK 4.1, libcurl, OpenSSL, D-Bus e Secret Service). A versão específica para o Nobara requer as funcionalidades da CPU da máquina e as bibliotecas do sistema. Execute `./tgam`. No Nobara, prefira usar o arquivo nativo correspondente; no entanto, o binário vinculado ao Debian genérico pode emitir avisos sobre a falta de metadados da versão da biblioteca libcurl em outras distribuições. No Windows 10 ou versões posteriores x64, são necessários o WebView2 Evergreen e o Windows Credential Manager. Inicie `tgam.exe`. Os executáveis para Linux e Windows não são assinados digitalmente.

## macOS 13 ou posterior

Verifique e extraia o ZIP universal do macOS. Mova o pacote `TG API Manager.app` inteiro para a pasta Aplicativos. Ele contém código para Apple Silicon e Intel, além do executável complementar do MCP da mesma versão em `Contents/MacOS`. Abra o aplicativo e adicione a URL da instalação. O aplicativo usa as Chaves de início de sessão para armazenar os tokens das sessões salvas e as chaves de criptografia local. Os links OAuth são abertos no navegador padrão.

A versão local possui assinatura ad hoc, sem Developer ID nem notarização. O sistema Gatekeeper pode impedir que ela seja aberta. Os testes nativos ainda estão em andamento. Em um Mac, verifique a assinatura usando o comando `codesign --verify --deep --strict --verbose=2 "/Applications/TG API Manager.app"`. Verifique também a configuração da primeira conta, o processo de login, a restauração da sessão após fechar o aplicativo, o logout, o histórico de navegação encriptado, o funcionamento do protocolo OAuth, as requisições nativas do sistema, bem como o complemento MCP em ambas as arquiteturas.

### Senhas da Apple

Os formulários de login e configuração na web utilizam as sugestões de preenchimento automático do navegador. O pacote padrão para desktop suporta o login manual e a opção “Lembre-se de mim”. No entanto, essa configuração não permite a utilização do seletor de senhas específico para cada domínio.

Uma versão específica preparada para uma única implantação pode definir o parâmetro `TGAM_MACOS_AUTOFILL_URL` durante a compilação, indicando o endereço HTTPS oficial da instalação, incluindo qualquer prefixo e sem o ponto final. O aplicativo assinado deve conter exatamente uma entrada do tipo `webcredentials:<hostname>` referente aos domínios associados. O site deve fornecer o identificador correspondente do aplicativo no recurso `webcredentials.apps`, no endereço `https://<hostname>/.well-known/apple-app-site-association`. Consulte a [guia da Apple sobre domínios associados](https://developer.apple.com/documentation/xcode/supporting-associated-domains). A versão de lançamento hospedada localmente limpa esse ajuste automaticamente. Nunca distribua as credenciais de assinatura juntamente com um arquivo compactado.

Em uma versão compatível, clique no campo vazio para o nome de usuário ou em **Senhas…**, selecione uma conta e, em seguida, escolha **Entrar**. Apenas o nome de usuário é inserido no formulário. O cliente nativo armazena a senha por até dois minutos, durante uma única tentativa de login. Foram testados casos de cancelamento da operação, inserção manual da senha, discrepâncias entre as informações da conta durante a reautenticação, além da separação entre diferentes perfis do usuário. O campo de seleção de senhas deve estar indisponível em todos os outros URLs relacionados.

## Conecte-se

Insira a URL pública da instalação, incluindo o prefixo. No aplicativo desktop, as requisições partem do seu computador. No navegador, elas partem do servidor. Ambos exigem uma conexão com o TGAM. Se o serviço de credenciais estiver bloqueado ou indisponível, alguns dados não poderão ser salvos. O diretório do aplicativo por usuário é `com.gunarbastos.tg-api-manager`, em `XDG_DATA_HOME` (normalmente `~/.local/share`) ou em `AppData\Roaming` no Windows. Os clientes verificam a compatibilidade do protocolo antes do login. Use versões compatíveis e atualize o cliente e o servidor sempre que mudar de protocolo. Perfis e identificadores de registros são metadados locais. Para ler os registros criptografados, você também precisa das chaves armazenadas no sistema operacional.

## Segurança da conta

Gere e armazene de forma segura o código de recuperação da senha. Para ativar o 2FA, confirme a senha atual, escaneie o código QR, verifique um novo código de seis dígitos e armazene os dez códigos de backup, cada um deles para uso único. A partir daí, cada novo login com senha ou por meio de um provedor exigirá o uso de um segundo fator de autenticação. Ao redefinir a senha, o 2FA permanecerá ativado. Se você perder o seu telefone, insira um código de backup ou entre em contato com o administrador.

## Cópia de segurança

Feche as outras janelas e salve os rascunhos. Em **Segurança da conta e administração → Cópia de segurança**, escolha uma senha forte e exclusiva e crie um arquivo criptografado. Restaure somente cópias confiáveis da mesma URL de instalação e da mesma conta conectada. Os registros correspondentes serão sobrescritos. Cada registro criptografado tem limite de 128 MiB. Conserve os dados antigos até verificar a restauração. A cópia inclui o histórico do aplicativo desktop, as autorizações salvas, as preferências, os vínculos salvos e os dados de recuperação. Transfira os arquivos originais separadamente, refaça os vínculos dos caminhos alterados e renove as autorizações expiradas. Restabeleça separadamente as sessões, as permissões e os registros do MCP. As exportações em JSON nativo contêm as definições e não permitem recuperar contas ou o histórico local.

## MCP e atualizações

O MCP é opcional. Abra **Configurações → MCP → Acesso**, revise as permissões, marque **Ativar MCP** e selecione **Salvar configurações**. Registre cada host em **Agentes**. Para atualizar, feche o TGAM e substitua todo o diretório extraído. Revise as atualizações do executável complementar gerenciado antes de reiniciar a sessão do host. Use sempre o executável complementar da mesma versão do TGAM. Antes de desinstalar, remova o registro de cada host e desative o MCP. Remover o diretório dos executáveis preserva os dados locais. Para excluir também um perfil e os registros locais associados, use **Remover servidor** antes de excluir os dados do aplicativo. Guarde as cópias de segurança em outro local.

## Idiomas

Antes do login, o TGAM segue o idioma do sistema ou do navegador. Para mudar de idioma, use o botão no canto superior direito. Após o login, a escolha vale para sua conta na web e no desktop. Em **Configurações → Geral → Idioma**, você pode escolher outro idioma para a referência de scripts, a ajuda sobre assinaturas de funções e as descrições das sugestões de código, ou manter o idioma do aplicativo.
