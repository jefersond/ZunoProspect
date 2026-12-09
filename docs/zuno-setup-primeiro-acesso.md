# Zuno Setup: entrega privada e primeiro acesso

## Fluxo de aceite
1. O controle de pagamento da Zanotelli envia exclusivamente pedidos Setup autenticados e confirmados ao receptor Zuno `zuno-setup-provision`. Compra pendente, dados do navegador e comprovante enviado por chat não liberam entrega. Estorno/cancelamento confirmado torna a revogação final para o mesmo pedido.
2. Para cliente que já usa a Zuno, use o link `/meu-setup` com o login existente e o e-mail confirmado da compra. Não redefina sua senha.
3. Para cliente novo, depois da confirmação e da autorização do envio, use o convite de uso único do Supabase Auth (`inviteUserByEmail`) com `redirectTo` apontando exatamente para a origem canônica da Zuno e `/meu-setup`. Autorize esse endereço exato nas URLs de redirecionamento do Auth. A sessão do convite leva à definição de senha antes de exibir o Setup; não gere, salve ou envie uma senha temporária. A emissão automatizada do convite e a validação do link por e-mail não fazem parte deste PR.
4. O cliente preenche o briefing em `/meu-setup`. A equipe abre `/admin/setup` com seu papel admin existente, monta a configuração e publica a entrega. O cliente consulta nicho, região, perfil de cliente e rotina no próprio Setup, sem planilhas. Esta primeira versão grava a configuração no espaço Setup; não a aplica às rotas gerais de prospecção, nem libera funcionalidades de assinatura.
5. `Ver planos` é um link secundário para a página habitual de preços; abrir e usar o Setup não exige plano recorrente, não inicia teste e não aciona checkout.

## Integração privada
- `POST {orderId,buyerEmail,approvedAt,paymentState}`. `paymentState` é `approved` ou `revoked`. Aprovação exige e-mail e horário ISO; revogação aceita os dois valores como `null`.
- Envie os cabeçalhos `x-zuno-setup-timestamp` (segundos Unix) e `x-zuno-setup-signature` (HMAC-SHA256 hexadecimal minúsculo de `timestamp + "." + bytes do JSON`), com segredo dedicado `ZUNO_SETUP_BRIDGE_SECRET`. Não compartilhe credenciais administrativas do Supabase entre projetos. Sucesso/idempotência responde `{"ok":true}`.
- O receptor não envia e-mail, não registra PII nos logs, não cria assinatura, não modifica o webhook legado e não é autorizado sem os cabeçalhos assinados. Os dados de entrega não são expostos pela tabela: leituras e escritas filtradas são por funções com privilégio restrito, validação de sessão e papel.
- Sem deploy, migração, configuração de redirecionamento e teste de convite/pagamento em ambiente homologado, mantenha a oferta avulsa bloqueada no atendimento automático.
