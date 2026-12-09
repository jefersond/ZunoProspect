// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import MeuSetup from "./MeuSetup";

const mocks = vi.hoisted(() => ({
  userId: "" as string,
  rpc: vi.fn(),
  updatePassword: vi.fn(),
}));
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: mocks.userId ? { id: mocks.userId } : null, loading: false }),
}));
vi.mock("@/integrations/supabase/client", () => ({
  supabase: { rpc: mocks.rpc, auth: { updateUser: mocks.updatePassword } },
}));
const screenFor = () => (
  <MemoryRouter initialEntries={["/meu-setup"]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <Routes>
      <Route path="/meu-setup" element={<MeuSetup />} />
      <Route path="/auth" element={<div>Entre com seu e-mail</div>} />
    </Routes>
  </MemoryRouter>
);

beforeEach(() => {
  mocks.userId = "";
  mocks.rpc.mockReset();
  mocks.updatePassword.mockReset();
});
afterEach(cleanup);

describe("private paid Setup workspace", () => {
  it("asks for login without trying to retrieve a setup order", async () => {
    render(screenFor());
    expect(await screen.findByText("Entre com seu e-mail")).toBeTruthy();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });

  it("requires password before showing delivery and makes plan selection optional", async () => {
    mocks.userId = "first-account";
    const unavailable = { data: { state: "unavailable", orders: [] }, error: null };
    const ready = { data: { state: "active", orders: [{
      id: "fixture-order", approved_at: "2026-12-09T18:00:00Z", briefing: null,
      configuration: { niche: "Clínicas", region: "Vitória", customer_profile: "Gestores", prospecting_routine: "Buscar na segunda" },
    }] }, error: null };
    mocks.rpc
      .mockResolvedValueOnce({ data: { state: "define_password", orders: [] }, error: null })
      .mockResolvedValueOnce(ready)
      .mockResolvedValueOnce(unavailable);
    mocks.updatePassword.mockResolvedValue({ error: null });
    const view = render(screenFor());
    expect(await screen.findByText("Crie sua senha de acesso")).toBeTruthy();
    expect(screen.queryByText("Clínicas")).toBeNull();
    expect(screen.queryByText("Ver planos")).toBeNull();
    fireEvent.change(screen.getByLabelText("Nova senha"), { target: { value: "valid-fixture-only" } });
    fireEvent.change(screen.getByLabelText("Confirme a senha"), { target: { value: "valid-fixture-only" } });
    fireEvent.click(screen.getByText("Salvar senha e acessar meu Setup"));
    expect(await screen.findByText("Seu Setup está pronto")).toBeTruthy();
    expect(mocks.updatePassword).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Ver planos").getAttribute("href")).toBe("/precos");

    mocks.userId = "another-account";
    view.rerender(screenFor());
    await screen.findByText(/Nenhum Setup liberado/);
    await waitFor(() => expect(screen.queryByText("Clínicas")).toBeNull());
    expect(screen.queryByText("Ver planos")).toBeNull();
    expect(mocks.rpc.mock.calls.map(args => args[0])).toEqual(Array(3).fill("my_setup_workspace"));
  });
});
