import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { ThemeProvider } from "@/components/ThemeProvider";
import { Suspense, lazy } from "react";
import { ExitIntentTracker } from "@/components/ExitIntentTracker";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { AdminErrorBoundary } from "@/components/AdminErrorBoundary";
import { useOAuthCallback } from "@/hooks/useOAuthCallback";
import LandingProspeccaoIA from "./pages/LandingProspeccaoIA";
import { AuthProvider } from "@/hooks/useAuth";
import { SellerProfileHost } from "@/components/profile/SellerProfileDialog";
import { ProtectedRoute } from "@/components/ProtectedRoute";
import { AdminRoute } from "@/components/AdminRoute";
import { initTracking } from "@/lib/tracking";

initTracking();

// Lazy load all pages except landing page for code splitting
const Auth = lazy(() => import("./pages/Auth"));
const AuthCallback = lazy(() => import("./pages/AuthCallback"));
const Prospeccao = lazy(() => import("./pages/Prospeccao"));
const Profile = lazy(() => import("./pages/Profile"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const Templates = lazy(() => import("./pages/Templates"));
const Historico = lazy(() => import("./pages/Historico"));
const LeadsSalvos = lazy(() => import("./pages/LeadsSalvos"));
const Pipeline = lazy(() => import("./pages/Pipeline"));
const Checkout = lazy(() => import("./pages/Checkout"));
const MeuSetup = lazy(() => import("./pages/MeuSetup"));
const AdminSetup = lazy(() => import("./pages/AdminSetup"));
const ResetPassword = lazy(() => import("./pages/ResetPassword"));
const AdminCommandCenter = lazy(() => import("./pages/AdminCommandCenter"));
const ApiDocs = lazy(() => import("./pages/ApiDocs"));
const Relatorios = lazy(() => import("./pages/Relatorios"));
const AdminEmail = lazy(() => import("./pages/AdminEmail"));
const AdminRealtime = lazy(() => import("./pages/AdminRealtime"));
const AdminAbandonedCheckouts = lazy(() => import("./pages/AdminAbandonedCheckouts"));
const AdminSystemHealth = lazy(() => import("./pages/AdminSystemHealth"));
const AdminLeads = lazy(() => import("./pages/AdminLeads"));
const AdminInstagram = lazy(() => import("./pages/AdminInstagram"));
const AdminMarketing = lazy(() => import("./pages/AdminMarketing"));
const AdminFunnel = lazy(() => import("./pages/AdminFunnel"));
const Precos = lazy(() => import("./pages/Precos"));
const DesignTokens = lazy(() => import("./pages/DesignTokens"));
const DemoPlanoIA = lazy(() => import("./pages/DemoPlanoIA"));
const NotFound = lazy(() => import("./pages/NotFound"));

const queryClient = new QueryClient();

// Simple loading fallback
const PageLoader = () => (
  <div className="min-h-screen flex items-center justify-center bg-background">
    <div className="animate-pulse text-muted-foreground">Carregando...</div>
  </div>
);

// Componente para preservar as UTMs de e-mails em redirecionamentos de rotas legadas
const LegacyRedirect = ({ to }: { to: string }) => {
  const location = useLocation();
  return <Navigate to={`${to}${location.search}`} replace />;
};

const AppContent = () => {
  // Handle OAuth callback tokens in URL hash (clean URL + redirect)
  const { isProcessing } = useOAuthCallback();
  const { pathname } = useLocation();

  // Show loader while processing OAuth callback
  if (isProcessing) {
    return <PageLoader />;
  }

  return (
    <>
      {pathname !== "/meu-setup" && pathname !== "/admin/setup" && <ExitIntentTracker />}
      <Suspense fallback={<PageLoader />}>
        <Routes>
          <Route path="/" element={<LandingProspeccaoIA />} />
          <Route path="/auth" element={<Auth />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/lp-prospeccao-ia" element={<Navigate to="/" replace />} />
          <Route path="/reset-password" element={<ResetPassword />} />
          
          <Route path="/meu-setup" element={<MeuSetup />} />
          <Route path="/admin/setup" element={<AdminRoute><AdminErrorBoundary><AdminSetup /></AdminErrorBoundary></AdminRoute>} />
          {/* Protected Routes */}
          <Route path="/prospeccao" element={<ProtectedRoute><Prospeccao /></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
          <Route path="/dashboard" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
          <Route path="/admin/central" element={<AdminRoute><AdminErrorBoundary><AdminCommandCenter /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/templates" element={<ProtectedRoute><Templates /></ProtectedRoute>} />
          <Route path="/historico" element={<ProtectedRoute><Historico /></ProtectedRoute>} />
          <Route path="/leads-salvos" element={<ProtectedRoute><LeadsSalvos /></ProtectedRoute>} />
          <Route path="/pipeline" element={<ProtectedRoute><Pipeline /></ProtectedRoute>} />
          <Route path="/relatorios" element={<ProtectedRoute><Relatorios /></ProtectedRoute>} />
          <Route path="/admin" element={<Navigate to="/admin/central" replace />} />
          <Route path="/admin/email" element={<AdminRoute><AdminErrorBoundary><AdminEmail /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/admin/realtime" element={<AdminRoute><AdminErrorBoundary><AdminRealtime /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/admin/checkouts-abandonados" element={<AdminRoute><AdminErrorBoundary><AdminAbandonedCheckouts /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/admin/system-health" element={<AdminRoute><AdminErrorBoundary><AdminSystemHealth /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/admin/leads" element={<AdminRoute><AdminErrorBoundary><AdminLeads /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/admin/instagram" element={<AdminRoute><AdminErrorBoundary><AdminInstagram /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/admin/marketing" element={<AdminRoute><AdminErrorBoundary><AdminMarketing /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/admin/funil" element={<AdminRoute><AdminErrorBoundary><AdminFunnel /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/sdr" element={<Navigate to="/prospeccao" replace />} />
          <Route path="/admin/sdr" element={<AdminRoute><AdminErrorBoundary><Navigate to="/prospeccao" replace /></AdminErrorBoundary></AdminRoute>} />
          <Route path="/api-docs" element={<ProtectedRoute><ApiDocs /></ProtectedRoute>} />
          <Route path="/checkout" element={<ProtectedRoute><Checkout /></ProtectedRoute>} />
          
          {/* Public or informational */}
          <Route path="/precos" element={<Precos />} />
          <Route path="/preco" element={<Navigate to="/precos" replace />} />
          <Route path="/design-tokens" element={<DesignTokens />} />
          {import.meta.env.DEV && <Route path="/demo-plano-ia" element={<DemoPlanoIA />} />}
          
          {/* Legacy Redirect Routes for Emails Retrocompatibility */}
          <Route path="/app/prospectar" element={<LegacyRedirect to="/prospeccao" />} />
          <Route path="/app/prospeccao" element={<LegacyRedirect to="/prospeccao" />} />
          <Route path="/prospectar" element={<LegacyRedirect to="/prospeccao" />} />
          <Route path="/app/upgrade" element={<LegacyRedirect to="/precos" />} />
          <Route path="/upgrade" element={<LegacyRedirect to="/precos" />} />
          <Route path="/login" element={<LegacyRedirect to="/auth" />} />
          
          {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </>
  );
};

const App = () => (
  <ErrorBoundary>
    <QueryClientProvider client={queryClient}>
      <ThemeProvider defaultTheme="light" storageKey="prospeccao-theme">
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <AuthProvider>
            <SellerProfileHost />
            <BrowserRouter>
              <AppContent />
            </BrowserRouter>
          </AuthProvider>
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  </ErrorBoundary>
);

export default App;
