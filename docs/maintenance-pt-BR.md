# Manutenção do TGAM

## Verificação do serviço

Execute `./tgam status`, `./tgam doctor` e `./tgam logs`. Verifique o espaço disponível no disco rígido, o URL configurado, o caminho do proxy, a confiabilidade do protocolo TLS, a precisão do relógio e a disponibilidade da porta. A falta ou o erro na chave de criptografia exigem a utilização da chave privada correspondente. Nunca crie uma chave substituta para um banco de dados existente.

## Cópia de segurança e restauração

Execute `./tgam backup` para criar um backup consistente durante uma interrupção breve. Guarde a senha em um local separado e copie o arquivo de backup para outro dispositivo. Use a opção `--plain` apenas em armazenamentos protegidos, pois até os arquivos de dump do banco de dados podem expor credenciais compartilhadas. Mantenha os certificados externos, as configurações de proxy e DNS em locais separados. Os registros do ambiente de trabalho e os arquivos fonte não devem ser incluídos nos backups do servidor.

Para a recuperação em caso de desastre, instale a versão correspondente em um host limpo, inicialize-o e, em seguida, execute `./tgam restore FILE`. Confirme a substituição somente após verificar o destino. Restaure os arquivos TLS externos e revise o URL público antes de iniciar o processo. Verifique o estado do sistema, faça login, confira as informações de associação, as configurações encriptadas, os scripts, as imagens e outros detalhes relevantes. Atualize os callbacks registrados caso o URL mude. As concessões externas expiradas ou revogadas podem exigir autorização novamente.

O arquivo encriptado contém um backup lógico do banco de dados PostgreSQL, a chave privada de 32 bytes, os arquivos .env e VERSION. O processo de restauração verifica todos os arquivos e aplica as instruções SQL em uma única transação. Esse processo também invalida as sessões ativas, redefini os links de ativação e restaura os códigos de recuperação salvos. Após uma falha, é necessário reemitir os códigos necessários e revisar as contas afetadas. A configuração antiga é salva sob o nome restored-config.private, enquanto a configuração atual permanece inalterada. Mantenha o backup anterior até que você verifique que tanto os dados quanto o acesso ao sistema estão funcionando corretamente. Se o aplicativo continuar parado após um erro, examine os registros e a chave antes de reiniciá-lo. Verifique também se há operações interrompidas antes de remover o arquivo .operator-lock.

## Transferir um espaço de trabalho

Com acesso administrativo ao servidor, use instalações com a mesma versão do esquema. Execute `./tgam workspace-export WORKSPACE_UUID` na origem. Copie o arquivo criptografado de `backups/` e envie a senha separadamente. Quem tiver ambos poderá ler os dados. Consulte os IDs com `docker compose exec postgres psql -U postgres -d tgam -c 'SELECT id, username FROM users'`.

Confira as identidades e crie `accounts.json` no destino com um mapeamento único para cada usuário, incluindo autores e titulares de dados pessoais, como `{"source-user-uuid":"destination-user-uuid"}`. Execute `./tgam workspace-import FILE accounts.json`. O destino usa a própria chave para proteger valores, ambientes pessoais e autorizações OAuth do servidor. Conflitos e mapeamentos incompletos cancelam a operação. Confira os membros e teste uma requisição. O limite é de 512 MiB de dados serializados em memória. A chave original, as contas, as sessões e os dados locais do Desktop ficam na origem.

## Atualizações

Mantenha o diretório de instalação original e um backup verificado. Execute `./tgam upgrade ARCHIVE`, utilizando os valores correspondentes de SHA256SUMS juntamente com o arquivo compactado. O sistema prepara a próxima versão da distribuição e realiza um backup antes da migração. Caso ocorram problemas, analise os registros de erro antes de executar `./tgam rollback`. A restauração do backup elimina todas as alterações feitas posteriormente. Nunca downgrade a aplicação em um banco de dados que já foi migrado. As atualizações principais do PostgreSQL exigem uma migração lógica testada separadamente.

As atualizações mantêm um backup criptografado antes da atualização, bem como a distribuição anterior, localizada na pasta previous/. Arquive esse diretório de forma segura fora da área de instalação antes da próxima atualização. Para realizar um rollback, é necessário utilizar a mesma senha de backup. É necessário reservar espaço suficiente para armazenar dois conjuntos de imagens e arquivos, além de várias cópias dos dados durante as operações de manutenção. Uma cópia de desenvolvimento não constitui um backup completo. Para uma instalação pré-empacotada, é necessário que um operador auxilie no processo de transferência do banco de dados e da chave pessoal correspondente para uma instalação isolada, sendo realizadas também testes antes da efetiva implementação.

Se você estiver atualizando uma instalação sem ter acesso como administrador, execute `./tgam recover-admin` no host e selecione explicitamente o usuário existente. Use o mesmo comando local para recuperar o acesso como administrador, caso você seja bloqueado. Mantenha a URL utilizada para essa recuperação em sigilo.

## Remoção

Interrompa o projeto usando o comando `./tgam stop`. Ao usar o `docker compose down` sem a exclusão dos volumes, os dados serão mantidos. Guarde o diretório de instalação e os backups para futuras recuperações. Se deseja excluir os dados permanentemente, verifique primeiro o conteúdo do projeto e faça um backup, e então execute o comando `docker compose down --volumes` apenas nessa instalação. Exclua também a configuração privada do projeto e quaisquer backups desnecessários. Não afete outros projetos ao realizar essa operação.
