# Caixa de pedido de contato da página principal

- O visitante pode fechar, continuar navegando ou iniciar uma conversa no WhatsApp oficial. Para enviar o formulário, informa nome, e-mail, WhatsApp e marca a autorização; não está ingressando em campanha nem autorizando marketing por e-mail.
- A função grava o texto e a versão do consentimento junto com horário do banco e origem, sem instalar pixel adicional, chamar agentes ou enviar uma mensagem. Um número digitado não prova titularidade. Não habilitar WhatsApp outbound a partir destas linhas.
- A tabela e a RPC não dão acesso a visitantes. O administrador existente vê os pedidos em /admin/funil e pode registrar retirada, com horário carimbado pelo banco. Revisar no painel pedidos não resolvidos ou retirados após 30 dias, sem excluir automaticamente; a retirada impede novo contato a partir daquele pedido. A lista não é exportada nem sincronizada automaticamente.
- Liberação em duas etapas: validar migração e função em ambiente de teste com identidades sintéticas; manter a chave de entrada do banco desativada por padrão. Só habilitar o pop-up VITE_LANDING_CONTACT_POPUP_ENABLED quando o endpoint estiver validado, com a origem exata autorizada, e o acesso privado e a retirada tiverem sido validados. Não configurar wildcard nem rodar teste com contato real.
- Verificar no preview em desktop e celular: fechamento, navegação livre, autorização inicialmente desmarcada, erro de validação, retorno de sucesso apenas após salvar e botão WhatsApp com final 7246.

A prévia do branch feat/landing-whatsapp-contact usa simulação local na interface. Ela deixa testar os controles com dados fictícios sem invocar o endpoint nem salvar dados. Não é a homologação do endpoint. O build da branch principal nunca entra nesse modo automaticamente.

## Instalação fechada em produção
A versão 20261206152544 foi registrada pelo Supabase ao aplicar a migração. O arquivo do PR usa a mesma versão e o mesmo SQL para não repetir a migração. A função implantada inicialmente mantém trava de instalação e JWT obrigatório, rejeitando pedidos antes de ler o conteúdo. A página pública e os disparos permanecem inalterados. Não remover a trava nem alterar os sinalizadores sem aprovação de publicação.

### Limite por origem

A versão de lançamento depende da função SQL `record_landing_contact_guarded`.
Ela mantém o teto global de 100 pedidos em 24 horas, trata reenvios por telefone
ou e-mail como duplicata e aceita até seis pedidos novos por rede a cada hora
UTC. O endereço de rede não é gravado: somente um identificador HMAC do IPv4
ou prefixo IPv6 /64 fica em uma tabela privada de contadores, com remoção dos
baldes antigos ao gravar um novo pedido. O formulário não autentica a posse de
um telefone nem autoriza campanhas, e o limite não elimina spam distribuído.

O endpoint usa apenas o cabeçalho de origem fornecido pelo ingresso gerenciado
do Supabase. Antes de habilitar, valide que o gateway efetivamente o fornece
e não repassa um valor escolhido pelo cliente, com a função ainda fechada
para visitantes. Se faltar um endereço válido, o endpoint recusa o pedido.
Não publique sem o ensaio hospedado e mantenha o WhatsApp manual visível.

A captura nova permanece desligada por padrão na tabela privada
`landing_contact_intake_switch`, mesmo se o código já estiver instalado.
Após a validação, habilite exclusivamente a linha única e a flag da interface;
para suspender novas entradas, desligue primeiro a linha do banco. Não há
necessidade de alterar configurações de checkout ou envio.
