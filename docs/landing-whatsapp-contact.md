# Caixa de pedido de contato da página principal

- O visitante pode fechar, continuar navegando ou iniciar uma conversa no WhatsApp oficial. Para enviar o formulário, informa nome, e-mail, WhatsApp e marca a autorização; não está ingressando em campanha nem autorizando marketing por e-mail.
- A função grava o texto e a versão do consentimento junto com horário do banco e origem, sem instalar pixel adicional, chamar agentes ou enviar uma mensagem. Um número digitado não prova titularidade. Não habilitar WhatsApp outbound a partir destas linhas.
- A tabela e a RPC não dão acesso a visitantes. Em operação, limitar acesso aos responsáveis; tratar retirada de autorização marcando withdrawn_at e encerrando contact_pending, e apagar pedidos antigos pela política de retenção definida antes da liberação. A lista não é exportada nem sincronizada automaticamente.
- Liberação em duas etapas: validar migração e função em ambiente de teste com identidades sintéticas; manter LANDING_CONTACT_INTAKE_ENABLED desativado por padrão. Só habilitar o pop-up VITE_LANDING_CONTACT_POPUP_ENABLED quando o endpoint estiver validado, com a origem exata autorizada, e o time tiver acesso operacional e processo de retenção/retirada definidos. Não configurar wildcard nem rodar teste com contato real.
- Verificar no preview em desktop e celular: fechamento, navegação livre, autorização inicialmente desmarcada, erro de validação, retorno de sucesso apenas após salvar e botão WhatsApp com final 7246.

A prévia do branch feat/landing-whatsapp-contact usa simulação local na interface. Ela deixa testar os controles com dados fictícios sem invocar o endpoint nem salvar dados. Não é a homologação do endpoint. O build da branch principal nunca entra nesse modo automaticamente.
