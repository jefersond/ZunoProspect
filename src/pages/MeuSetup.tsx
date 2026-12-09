import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { Link, Navigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { supabase } from "@/integrations/supabase/client";
import { APP_ROUTES } from "@/config/appRoutes";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

type Briefing = { offer: string; audience: string; region: string; goal: string };
type Configuration = { niche: string; region: string; customer_profile: string; prospecting_routine: string };
type Order = { id: string; approved_at: string; briefing: Briefing | null; configuration: Configuration | null };
type Workspace = { state: "unavailable" | "define_password" | "active"; orders: Order[] };
const briefLabels = { offer: "O que sua empresa oferece?", audience: "Quem você quer alcançar?", region: "Em quais cidades ou regiões?", goal: "Qual é seu objetivo com a prospecção?" };
const configLabels = { niche: "Nicho", region: "Região", customer_profile: "Perfil de cliente", prospecting_routine: "Rotina de prospecção" };

function TextFields({ labels, values }: { labels: Record<string, string>; values: Record<string, string> }) {
  return <dl className="space-y-3">{Object.entries(labels).map(([key, label]) =>
    <div key={key}><dt className="font-semibold">{label}</dt><dd className="whitespace-pre-wrap break-words text-muted-foreground">{values[key]}</dd></div>
  )}</dl>;
}

function SetupOrder({ order, reload }: { order: Order; reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    try {
      const { data, error } = await supabase.rpc("save_setup_briefing", {
        p_order_id: order.id, p_offer: String(form.get("offer") ?? ""), p_audience: String(form.get("audience") ?? ""),
        p_region: String(form.get("region") ?? ""), p_goal: String(form.get("goal") ?? ""),
      });
      if (error || !data) setError("Não consegui salvar agora. Atualize a página para conferir o status.");
      else reload();
    } catch { setError("Não consegui salvar agora. Tente de novo."); }
    finally { setBusy(false); }
  };
  return <Card>
    <CardHeader><CardTitle>{order.configuration ? "Seu Setup está pronto" : order.briefing ? "Setup em preparação" : "Conte sobre sua empresa"}</CardTitle></CardHeader>
    <CardContent className="space-y-4">
      <p className="text-sm text-muted-foreground">Pagamento confirmado em {new Date(order.approved_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}.</p>
      {order.configuration ? <TextFields labels={configLabels} values={order.configuration} /> :
        order.briefing ? <p>Recebemos seu briefing. A equipe da Zuno vai preparar a configuração inicial e deixar tudo aqui para você consultar.</p> :
        <form className="space-y-4" onSubmit={submit}>
          <p>Você conta o básico. A equipe da Zuno faz a configuração e publica a entrega nesta página.</p>
          {Object.entries(briefLabels).map(([name, label]) =>
            <label key={name} className="block space-y-1"><span>{label}</span>
              <textarea name={name} required maxLength={1000} className="block w-full min-h-20 rounded-md border bg-background p-2" />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <Button type="submit" disabled={busy}>{busy ? "Salvando..." : "Enviar briefing"}</Button>
        </form>}
    </CardContent>
  </Card>;
}

function FirstSetupPassword({ reload }: { reload: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password") ?? "");
    if (password.length < 12 || password !== form.get("confirm")) {
      setError("Use pelo menos 12 caracteres e confirme a mesma senha."); return;
    }
    setBusy(true); setError("");
    try {
      const { error } = await supabase.auth.updateUser({ password });
      if (error) setError("Não consegui salvar a senha. Confirme os requisitos ou tente novamente.");
      else reload();
    } catch { setError("Não consegui salvar a senha. Tente novamente."); }
    finally { setBusy(false); }
  };
  return <Card>
    <CardHeader><CardTitle>Crie sua senha de acesso</CardTitle></CardHeader>
    <CardContent>
      <form onSubmit={submit} className="space-y-4">
        <p>Ela vai ser usada com seu e-mail para entrar na Zuno nas próximas vezes.</p>
        <label className="block space-y-1"><span>Nova senha</span><Input name="password" type="password" autoComplete="new-password" minLength={12} required /></label>
        <label className="block space-y-1"><span>Confirme a senha</span><Input name="confirm" type="password" autoComplete="new-password" minLength={12} required /></label>
        {error && <p role="alert">{error}</p>}
        <Button type="submit" disabled={busy}>{busy ? "Salvando..." : "Salvar senha e acessar meu Setup"}</Button>
      </form>
    </CardContent>
  </Card>;
}

function CustomerSetup({ userId }: { userId: string }) {
  const [workspace, setWorkspace] = useState<Workspace>();
  const [failed, setFailed] = useState(false);
  const [loadKey, setLoadKey] = useState(0);
  const reload = () => setLoadKey((key) => key + 1);
  useEffect(() => {
    let current = true;
    void (async () => {
      setFailed(false);
      try {
        const { data, error } = await supabase.rpc("my_setup_workspace");
        if (!current) return;
        if (error) { setWorkspace(undefined); setFailed(true); }
        else setWorkspace(data as unknown as Workspace);
      } catch { if (current) { setWorkspace(undefined); setFailed(true); } }
    })();
    return () => { current = false; };
  }, [userId, loadKey]);
  return <main className="mx-auto min-h-screen max-w-2xl space-y-5 px-4 py-10">
    <h1 className="text-3xl font-semibold">Meu Zuno Setup</h1>
    {failed ? <div role="alert"><p>Não consegui carregar seu Setup agora.</p><Button onClick={reload} variant="outline">Tentar novamente</Button></div> :
     !workspace ? <p role="status">Buscando seu pedido...</p> :
     workspace.state === "define_password" ? <FirstSetupPassword reload={reload} /> :
     workspace.state === "unavailable" ? <p>Nenhum Setup liberado nesta conta. Entre com o e-mail usado na compra ou solicite ajuda à equipe da Zuno.</p> :
     <>
       {workspace.orders.map((order) => <SetupOrder key={order.id} order={order} reload={reload} />)}
       <footer className="pt-3 text-sm text-muted-foreground"><Link className="underline underline-offset-4 hover:text-foreground" to={APP_ROUTES.upgrade}>Ver planos</Link></footer>
     </>}
  </main>;
}

export default function MeuSetup() {
  const { user, loading } = useAuth();
  if (loading) return <p className="p-6" role="status">Carregando...</p>;
  if (!user) return <Navigate to="/auth?returnTo=%2Fmeu-setup" replace />;
  return <CustomerSetup key={user.id} userId={user.id} />;
}
